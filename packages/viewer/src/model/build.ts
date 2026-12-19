// Builds the viewer's model from the store (read-only), the config and the flow files.

import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { type Config, loadFlows } from '@trazo/format'
import { imageSize } from '@trazo/diff/masks'
import { BUSY_MS, flowRunState, imagePath, objectPath, runState } from '@trazo/store'
import { computeChanges, type Shot, sinceAccepted } from './changes.ts'
import { repoLogs } from './commits.ts'
import { expoRouterRoutes, pathUnder, routeMatches } from './coverage.ts'
import type { Capture, Coverage, Landmark, Model, ModelChange, ModelRun, Visit } from './types.ts'

export interface BuildOptions {
  config: Config
  /** The store folder; default: the config's. */
  storeDir?: string
  readOnly: boolean
  /** Write diff summaries and highlight images into the store's objects (default true). */
  cache?: boolean
  /** Read the commits between recorded commits with `git log` (default true). */
  gitLog?: boolean
  /**
   * The first run the model keeps: a run id, or an ISO date-time (runs started at or after it).
   * Older runs, their steps and captures, and the decisions that name them are left out (an export
   * cut with `publishSince`).
   */
  since?: string
}

/**
 * Where a `since` cut falls: the run it names (by id), else the time it reads as. Runs at or after
 * it, in store order (started, then id), are kept. Throws with a plain sentence when it is neither.
 */
export function cutOf(
  since: string,
  runs: { id: string; started: string }[],
): { at: string; run?: string; keeps: (r: { id: string; started: string }) => boolean } {
  const named = runs.find((r) => r.id === since)
  if (named)
    return {
      at: named.started,
      run: named.id,
      keeps: (r) => r.started > named.started || (r.started === named.started && r.id >= named.id),
    }
  const ms = /^\d{4}-\d{2}-\d{2}(T|$)/.test(since) ? Date.parse(since) : Number.NaN
  if (Number.isNaN(ms))
    throw new Error(
      `\`${since}\` is neither a run of this store nor an ISO date-time such as 2026-01-05T10:00:00Z.`,
    )
  const at = new Date(ms).toISOString()
  return { at, keeps: (r) => Date.parse(r.started) >= ms }
}

interface StepRaw {
  run: string
  flowRun: number
  runFlow: string
  idx: number
  target: string
  platform: string
  profile: string | null
  screen: string | null
  image: string | null
  tree: string | null
  url: string | null
  result: string
  ms: number
  error: string | null
  masks: string | null
  replaces: string | null
  status: string | null
  captured: number | null // 0: the step says `capture: false`
  note: string | null
}

const WORD: Record<string, string> = { ios: 'iOS', android: 'Android', web: 'Web', site: 'Site' }

/** `ios-iphone-18-pro` → "iOS · iphone 18 pro"; `web-390` → "Web · 390 px". */
export function profileLabel(key: string): string {
  const [head, ...rest] = key.split('-')
  const tail = rest.join('-')
  const word = WORD[head ?? ''] ?? head ?? key
  if (!tail) return word
  return `${word} · ${/^\d+$/.test(tail) ? `${tail} px` : tail.replace(/-/g, ' ')}`
}

function profilePlatform(key: string, platform: string): 'ios' | 'android' | 'web' {
  if (platform === 'ios' || platform === 'android' || platform === 'web') return platform
  return key.startsWith('ios') ? 'ios' : key.startsWith('android') ? 'android' : 'web'
}

/** How much of a step error a published model keeps: its first line, cut to this many characters. */
const PUBLIC_ERROR_CHARS = 160

/**
 * A step error as a published (read-only) model carries it: the first line only, cut short. The
 * rest can hold a command's output, a backend's answer or a file path.
 */
export function publicError(error: string): string {
  const first = (error.split('\n')[0] ?? '').trim()
  return first.length > PUBLIC_ERROR_CHARS ? `${first.slice(0, PUBLIC_ERROR_CHARS - 1)}…` : first
}

/** A URL as a published model carries it: without its query string or fragment (a token, a code). */
export function publicUrl(url: string): string {
  const cut = url.search(/[?#]/)
  return cut === -1 ? url : url.slice(0, cut)
}

export function storeDirOf(config: Config): string {
  return resolve(config.dir, config.store)
}

export type Decisions = Pick<Model, 'labels' | 'accepted'>

/**
 * A built model, and how to apply new decisions to it without building it again: an acceptance
 * changes which captures new runs are compared with (spec 6.8), so the changes are redone too.
 */
export interface Built {
  model: Model
  decide(decisions: Decisions): Promise<Model>
}

export async function buildModel(opts: BuildOptions): Promise<Model> {
  return (await build(opts)).model
}

export async function build(opts: BuildOptions): Promise<Built> {
  const { config } = opts
  const dir = opts.storeDir ?? storeDirOf(config)
  const db = new DatabaseSync(join(dir, 'store.sqlite'), { readOnly: true, timeout: BUSY_MS })
  let built: { model: Model; base: ModelChange[]; input: Parameters<typeof sinceAccepted>[3] }
  try {
    built = await fromDb(db, dir, opts)
  } finally {
    db.close()
  }
  const decide = async (d: Decisions): Promise<Model> => {
    const labeled = (c: ModelChange) =>
      d.labels.some(
        (l) =>
          l.screen === c.screen && l.profile === c.profile && l.from === c.from && l.to === c.to,
      )
    const changes = await sinceAccepted(built.base, d.accepted, labeled, built.input)
    return { ...built.model, ...d, changes }
  }
  return { model: await decide(built.model), decide }
}

async function fromDb(
  db: DatabaseSync,
  dir: string,
  opts: BuildOptions,
): Promise<{ model: Model; base: ModelChange[]; input: Parameters<typeof sinceAccepted>[3] }> {
  const { config } = opts
  const cols = new Set(
    (db.prepare('PRAGMA table_info(steps)').all() as { name: string }[]).map((c) => c.name),
  )
  const opt = (c: string) => (cols.has(c) ? `s.${c}` : 'NULL')

  // A store from before runs kept their pid has no such column (the model opens it read-only).
  const runCols = new Set(
    (db.prepare('PRAGMA table_info(runs)').all() as { name: string }[]).map((c) => c.name),
  )
  let runRows = db
    .prepare(
      `SELECT id, started, finished, platform, result, ${runCols.has('pid') ? 'pid' : 'NULL'} AS pid
       FROM runs ORDER BY started, id`,
    )
    .all() as unknown as {
    id: string
    started: string
    finished: string | null
    platform: string
    result: string | null
    pid: number | null
  }[]
  // A `since` cut: only the runs at or after it are read at all (spec 6.9).
  let cut: ReturnType<typeof cutOf> | undefined
  if (opts.since !== undefined) {
    const c = cutOf(opts.since, runRows)
    cut = c
    runRows = runRows.filter((r) => c.keeps(r))
    if (runRows.length === 0)
      throw new Error(`No run of this store is at or after \`${opts.since}\`.`)
  }
  const kept = new Set(runRows.map((r) => r.id))
  const isKept = (run: string) => cut === undefined || kept.has(run)
  // No result: running while its process lives, else interrupted (a kill -9, a crash).
  const stateOf = new Map(runRows.map((r) => [r.id, runState(r)]))
  const commitRows = (
    db
      .prepare(
        'SELECT run, repo, commit_id AS "commit", branch, dirty FROM run_commits ORDER BY repo',
      )
      .all() as unknown as {
      run: string
      repo: string
      commit: string
      branch: string
      dirty: number
    }[]
  ).filter((c) => isKept(c.run))
  const flowRunRows = (
    db.prepare('SELECT id, run, flow, result FROM flow_runs ORDER BY id').all() as unknown as {
      id: number
      run: string
      flow: string
      result: string | null
    }[]
  ).filter((f) => isKept(f.run))
  let steps = db
    .prepare(
      `SELECT f.run AS run, f.id AS flowRun, f.flow AS runFlow, s.idx, s.target, s.platform,
              s.profile, s.screen, s.image, s.tree, s.url, s.result, s.ms, s.error,
              ${opt('masks')} AS masks, ${opt('replaces')} AS replaces, ${opt('status')} AS status,
              ${opt('captured')} AS captured, ${opt('note')} AS note
       FROM steps s JOIN flow_runs f ON f.id = s.flow_run JOIN runs r ON r.id = f.run
       ORDER BY r.started, r.id, f.id, s.idx`,
    )
    .all() as unknown as StepRaw[]
  if (cut) steps = steps.filter((s) => isKept(s.run))

  // A published model is read by anyone the folder is shared with: see publicError and publicUrl.
  if (opts.readOnly)
    for (const s of steps) {
      if (s.error) s.error = publicError(s.error)
      if (s.url) s.url = publicUrl(s.url)
    }

  const kinds = new Map(Object.values(config.targets).map((t) => [t.name, t.kind]))
  const isApp = (target: string) => kinds.get(target) === 'app'

  // The run's app profile: the profile its app steps ran on.
  const runProfile = new Map<string, string>()
  for (const s of steps)
    if (s.profile && isApp(s.target) && !runProfile.has(s.run)) runProfile.set(s.run, s.profile)
  for (const s of steps) if (s.profile && !runProfile.has(s.run)) runProfile.set(s.run, s.profile)

  const msOf = new Map<number, number>()
  for (const s of steps) msOf.set(s.flowRun, (msOf.get(s.flowRun) ?? 0) + s.ms)

  const runs: ModelRun[] = runRows.map((r) => {
    const profile = runProfile.get(r.id)
    return {
      id: r.id,
      started: r.started,
      ...(r.finished ? { finished: r.finished } : {}),
      platform: r.platform,
      ...(profile ? { profile } : {}),
      result: stateOf.get(r.id) ?? 'interrupted',
      commits: commitRows
        .filter((c) => c.run === r.id)
        .map((c) => ({ repo: c.repo, commit: c.commit, branch: c.branch, dirty: c.dirty === 1 })),
      flows: flowRunRows
        .filter((f) => f.run === r.id)
        .map((f) => ({
          name: f.flow,
          result: flowRunState(f.result, stateOf.get(r.id) ?? 'interrupted'),
          ms: msOf.get(f.id) ?? 0,
        })),
    }
  })

  // Captures, shots (captures with what the diff needs) and visits, in store order.
  const captures: Capture[] = []
  const shots: Shot[] = []
  const visits: Visit[] = []
  const byFlowRun = new Map<number, Visit>()
  const profiles = new Map<string, 'ios' | 'android' | 'web'>()
  const screens = new Map<string, { target: string; name: string; profiles: Set<string> }>()
  for (const s of steps) {
    let v = byFlowRun.get(s.flowRun)
    if (!v) {
      v = { run: s.run, flow: s.runFlow, profile: runProfile.get(s.run) ?? '', items: [] }
      byFlowRun.set(s.flowRun, v)
      visits.push(v)
    }
    const key = s.screen ? `${s.target}/${s.screen}` : undefined
    v.items.push({
      target: s.target,
      ...(key ? { screen: key } : {}),
      ...(s.profile ? { profile: s.profile } : {}),
      platform: s.platform,
      result: s.result,
      step: s.idx,
      ms: s.ms,
      ...(s.image ? { image: s.image } : {}),
      ...(s.error ? { error: s.error } : {}),
      ...(s.status ? { status: s.status } : {}),
      ...(s.captured === 0 ? { notCaptured: true as const } : {}),
      ...(s.platform === 'backend' && s.url ? { request: s.url } : {}),
      ...(s.note ? { note: s.note } : {}),
    })
    if (s.profile && !profiles.has(s.profile))
      profiles.set(s.profile, profilePlatform(s.profile, s.platform))
    // Spec 6.5: a failed step's capture is shown on its run page (the visits above) but is no
    // capture of the screen: never a baseline, never diffed as a design change.
    if (!key || !s.image || !s.profile || !s.screen || s.result !== 'ok') continue
    const sc = screens.get(key) ?? { target: s.target, name: s.screen, profiles: new Set() }
    sc.profiles.add(s.profile)
    screens.set(key, sc)
    const c: Capture = {
      screen: key,
      profile: s.profile,
      run: s.run,
      flow: s.runFlow,
      step: s.idx,
      image: s.image,
      ...(s.tree ? { tree: s.tree } : {}),
      result: s.result,
      ms: s.ms,
      ...(s.url ? { url: s.url } : {}),
      ...(s.error ? { error: s.error } : {}),
      ...(s.status ? { status: s.status } : {}),
    }
    captures.push(c)
    shots.push({
      ...c,
      flowRun: s.flowRun,
      app: runProfile.get(s.run) ?? '',
      target: s.target,
      name: s.screen,
      masks: s.masks ? JSON.parse(s.masks) : [],
      replaces: s.replaces ? JSON.parse(s.replaces) : [],
      platform: s.platform,
    })
  }

  // Flows: the files' titles; a flow that ran but has no file any more keeps its name.
  const loaded = loadFlows(config).flows
  const ranTargets = new Map<string, Set<string>>()
  for (const s of steps) {
    const set = ranTargets.get(s.runFlow) ?? new Set()
    set.add(s.target)
    ranTargets.set(s.runFlow, set)
  }
  const targetOrder = Object.keys(config.targets)
  const byTarget = (a: string, b: string) => targetOrder.indexOf(a) - targetOrder.indexOf(b)
  const names = [...new Set([...loaded.keys(), ...ranTargets.keys()])]
  const flows = names.map((name) => {
    const f = loaded.get(name)
    const ts = new Set([
      ...(ranTargets.get(name) ?? []),
      ...(f?.steps.flatMap((s) => (s.on ? [s.on] : [])) ?? []),
    ])
    return {
      name,
      title: f?.title ?? name,
      ...(f?.description ? { description: f.description } : {}),
      category: f?.category ?? '',
      targets: [...ts].sort(byTarget),
    }
  })

  const decisions = readDecisions(db)
  // A cut export names no older run: a label between runs it left out goes, and so does an
  // acceptance from one (the screen then reads as not accepted). A row from before acceptances
  // kept their run stays only when a kept capture has its image.
  const keptImages = new Set(captures.map((c) => c.image))
  const labels = cut
    ? decisions.labels.filter((l) => isKept(l.from) && isKept(l.to))
    : decisions.labels
  const accepted = cut
    ? decisions.accepted.filter((a) => (a.run ? isKept(a.run) : keptImages.has(a.image)))
    : decisions.accepted

  const flowResult = new Map(flowRunRows.map((f) => [`${f.run}|${f.flow}`, f.result ?? undefined]))
  const input = {
    runs: runs.map((r) => r.id),
    shots,
    visits,
    flowResult: (run: string, flow: string) => flowResult.get(`${run}|${flow}`),
    load: async (hash: string) => readObject(dir, hash),
    dir,
    cache: opts.cache ?? true,
  }
  const changes = await computeChanges(input)

  const repos = Object.fromEntries(
    Object.entries(config.repos ?? {}).map(([name, d]) => [name, resolve(config.dir, d)]),
  )
  const log = opts.gitLog === false ? [] : await repoLogs(runs, repos)

  const coverage = coverageOf(config, loaded, steps)
  // The landmarks the flow files list per screen: they win over an accepted capture's (spec 6.4).
  // The first flow's list is shown, with how many other flows list some for the screen.
  const flowLandmarks = new Map<string, { items: Landmark[]; flow: string; others: number }>()
  const listing = new Map<string, Set<string>>()
  for (const f of loaded.values())
    for (const st of f.steps) {
      if (st.screen === undefined || !st.landmarks?.length) continue
      const key = `${st.on}/${st.screen}`
      const flows = listing.get(key) ?? new Set()
      flows.add(f.name)
      listing.set(key, flows)
      if (!flowLandmarks.has(key))
        flowLandmarks.set(key, { items: st.landmarks, flow: f.name, others: 0 })
    }
  for (const [key, lm] of flowLandmarks) lm.others = (listing.get(key)?.size ?? 1) - 1

  const model: Model = {
    readOnly: opts.readOnly,
    built: new Date().toISOString(),
    ...(cut ? { since: { at: cut.at, ...(cut.run ? { run: cut.run } : {}) } } : {}),
    ...(config.startView ? { start: config.startView } : {}),
    targets: Object.values(config.targets).map((t) => ({
      name: t.name,
      kind: t.kind,
      title: t.name,
    })),
    profiles: [...profiles].map(([key, platform]) => {
      const first = captures.find((c) => c.profile === key)
      const size = first ? sizeOf(dir, first.image) : undefined
      return { key, platform, label: profileLabel(key), ...(size ? { size } : {}) }
    }),
    runs,
    flows,
    screens: [...screens].map(([key, s]) => {
      const lm = flowLandmarks.get(key)
      return {
        key,
        target: s.target,
        name: s.name,
        title: s.name,
        profiles: [...s.profiles],
        ...(lm ? { landmarks: lm } : {}),
      }
    }),
    captures,
    visits,
    changes,
    labels,
    accepted,
    log,
    ...(coverage.length ? { coverage } : {}),
  }
  return { model, base: changes, input }
}

/**
 * For each app target with `screens:`, its routes and the first run (per profile) that reached
 * each: a passed step whose URL is under the route, or whose screen a flow step declares with
 * `route:` (phones record no URL). Steps come in time order, so the first match is the first run.
 */
function coverageOf(
  config: Config,
  flows: ReturnType<typeof loadFlows>['flows'],
  steps: StepRaw[],
): Coverage[] {
  const out: Coverage[] = []
  for (const target of Object.values(config.targets)) {
    if (target.kind !== 'app' || !target.screens) continue
    const routes = expoRouterRoutes(target.screens.expoRouter)
    const declared = new Map<string, string[]>() // screen name → its `route:`s
    for (const f of flows.values())
      for (const st of f.steps)
        if (st.on === target.name && st.screen !== undefined && st.route !== undefined)
          declared.set(st.screen, [...(declared.get(st.screen) ?? []), st.route])
    const reached = new Map<string, Coverage['routes'][number]['reached']>()
    for (const s of steps) {
      if (s.target !== target.name || s.result !== 'ok' || !s.profile) continue
      const paths = [
        ...(s.url ? [pathUnder(s.url, target.web)] : []),
        ...(s.screen ? (declared.get(s.screen) ?? []) : []),
      ]
      if (paths.length === 0) continue
      for (const route of routes) {
        if (!paths.some((p) => routeMatches(route, p))) continue
        const list = reached.get(route) ?? []
        if (list.some((r) => r.profile === s.profile)) continue
        list.push({
          profile: s.profile,
          run: s.run,
          ...(s.screen ? { screen: `${s.target}/${s.screen}` } : {}),
        })
        reached.set(route, list)
      }
    }
    out.push({
      target: target.name,
      routes: routes.map((route) => ({ route, reached: reached.get(route) ?? [] })),
    })
  }
  return out
}

/** The people's and agents' decisions: labels and accepted captures, oldest first. */
export function readDecisions(db: DatabaseSync): Pick<Model, 'labels' | 'accepted'> {
  const labels = (
    db
      .prepare(
        `SELECT target, screen, profile, run_a AS "from", run_b AS "to", verdict, reason,
                labeled_by AS "by", at FROM labels ORDER BY at`,
      )
      .all() as unknown as (Model['labels'][number] & { target: string })[]
  ).map(({ target, ...l }) => ({ ...l, screen: `${target}/${l.screen}` }))
  // A store from before acceptances kept their run has no such column (opened read-only).
  const acceptedCols = new Set(
    (db.prepare('PRAGMA table_info(accepted)').all() as { name: string }[]).map((c) => c.name),
  )
  const hasRun = acceptedCols.has('run')
  const accepted = (
    db
      .prepare(
        `SELECT target, screen, profile, image, tree, accepted_by AS "by", at, note,
                ${hasRun ? 'run' : 'NULL'} AS run,
                ${acceptedCols.has('landmarks') ? 'landmarks' : 'NULL'} AS landmarks
         FROM accepted ORDER BY at`,
      )
      .all() as unknown as {
      target: string
      screen: string
      profile: string
      image: string
      tree: string | null
      by: string
      at: string
      note: string | null
      run: string | null
      landmarks: string | null
    }[]
  ).map((a) => ({
    screen: `${a.target}/${a.screen}`,
    profile: a.profile,
    image: a.image,
    tree: a.tree ?? '',
    by: a.by,
    at: a.at,
    ...(a.note ? { note: a.note } : {}),
    ...(a.run ? { run: a.run } : {}),
    ...(a.landmarks ? { landmarks: JSON.parse(a.landmarks) as Landmark[] } : {}),
  }))
  return { labels, accepted }
}

/** Reads the decisions again from the store, for a model whose runs did not change. */
export function readDecisionsFrom(storeDir: string): Pick<Model, 'labels' | 'accepted'> {
  const db = new DatabaseSync(join(storeDir, 'store.sqlite'), { readOnly: true, timeout: BUSY_MS })
  try {
    return readDecisions(db)
  } finally {
    db.close()
  }
}

/** An object's bytes: a screenshot's or an element tree's. */
export function readObject(dir: string, hash: string): Uint8Array {
  for (const path of [imagePath(dir, hash), objectPath(dir, hash, 'json')]) {
    try {
      return readFileSync(path)
    } catch {
      // try the next one
    }
  }
  throw new Error(`The object ${hash} is not in the store.`)
}

/** A screenshot's width and height; undefined when unreadable. */
function sizeOf(dir: string, hash: string): [number, number] | undefined {
  try {
    return imageSize(readFileSync(imagePath(dir, hash)))
  } catch {
    return undefined
  }
}
