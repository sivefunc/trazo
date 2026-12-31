/* The app's view of the model: the names the views call, over the real runs, flows and captures.
   A run is one platform's run, numbered 1… in time order; the run pickers and the time slider
   walk them all. Each screen shows its latest capture at or before the picked run, on the picked
   profile (a site's screens on the site's own profile). */
import { latestCapture, runOrder, runsAgo, visitAt, visitScreens } from '../src/model/query.ts'
import type {
  Capture,
  ChangeKind,
  Landmark,
  Model,
  ModelChange,
  ModelRun,
  Visit,
} from '../src/model/types.ts'

export type Plat = 'ios' | 'android' | 'web'
export type ProfKey = string
export type Target = string
export type Category = string
export type Res = 'pass' | 'fail' | 'warn' | 'skip'
export type Kind = ChangeKind

export interface Run {
  n: number
  id: string
  date: string
  at: string
  plat: Plat
  prof: ProfKey
  res: Res
  word: string // passed, failed, interrupted, running
  dur: string
  sha: Record<string, string>
  dirty: boolean
  flows: ModelRun['flows']
}
export interface Profile {
  key: string
  label: string
  long: string
  plat: Plat
  icon: 'phone' | 'android' | 'web' | 'desk' | 'aa'
  size: [number, number]
}
export interface Screen {
  key: string
  t: Target
  kind: 'app' | 'site' | 'backend'
  title: string
  name: string
  profiles: string[]
}
export interface Change {
  id: string
  run: number // the later run
  prev: number // the earlier run
  screen: string
  kind: Kind
  prof: ProfKey
  label: 'bug' | 'intended' | null
  labelReason?: string
  labelBy?: string
  labelAt?: string
  px: number | null
  reason: string
  sentences: string[]
  flows: string[]
  raw: ModelChange
  /* merge: the screens merged; split: the screen split and its parts; renamed: the old name */
  sources?: string[]
  source?: string
  parts?: string[]
  from?: string
  overlap?: number
  sim?: number
}
export interface Flow {
  id: string
  t: Target[]
  cat: Category
  title: string
  d: string
  cross: boolean
}

/* ---------- filled from the model before the first render ---------- */
export let M: Model
export let RUNS: Run[] = []
/** The store's run and flow results, as the viewer says them. */
export const RESULT_WORD: Record<string, string> = {
  ok: 'passed',
  failed: 'failed',
  interrupted: 'interrupted',
  running: 'running',
}
export let PROFILES: Record<string, Profile> = {}
/** the app's profiles, the ones the profile switch offers */
export let PROF_KEYS: ProfKey[] = []
export let SC: Record<string, Screen> = {}
export let SCREEN_NAMES: string[] = []
export let CHANGES: Change[] = []
export let CATEGORIES: Category[] = []
export let FLOWS: Flow[] = []
export let TARGETS: { name: string; kind: 'app' | 'site' | 'backend' }[] = []
/** the images a published viewer has as PNG */
let PNG = new Set<string>()
/** `screen|profile|image` of every accepted capture */
let ACCEPTED = new Set<string>()
/** `screen|profile|image|run` of every acceptance; `*` for a row that does not name its run */
let ACCEPTED_IN = new Set<string>()
const acceptedIn = (screen: string, profile: string, image: string, run: string) =>
  ACCEPTED_IN.has(`${screen}|${profile}|${image}|${run}`) ||
  ACCEPTED_IN.has(`${screen}|${profile}|${image}|*`)

const PLAT_WORD: Record<Plat, string> = { ios: 'iOS', android: 'Android', web: 'Web' }

function duration(ms: number): string {
  if (ms < 1000) return `${ms} ms`
  const s = Math.round(ms / 100) / 10
  if (s < 60) return `${s.toFixed(1)} s`
  const m = Math.floor(s / 60)
  return `${m}m ${String(Math.round(s - m * 60)).padStart(2, '0')}s`
}

function iconOf(plat: Plat, size: [number, number], site: boolean): Profile['icon'] {
  if (plat === 'ios') return 'phone'
  if (plat === 'android') return 'android'
  return site || size[0] > size[1] ? 'desk' : 'web'
}

export function setModel(model: Model): void {
  M = model
  PNG = new Set(model.png)
  TARGETS = model.targets.map((t) => ({ name: t.name, kind: t.kind }))
  const kindOf = new Map(model.targets.map((t) => [t.name, t.kind]))
  const appProfiles = [...new Set(model.runs.flatMap((r) => (r.profile ? [r.profile] : [])))]
  const siteProfiles = new Set(
    model.captures
      .filter((c) => kindOf.get(c.screen.split('/')[0] ?? '') === 'site')
      .map((c) => c.profile),
  )
  PROFILES = {}
  for (const p of model.profiles) {
    const size = p.size ?? (p.platform === 'web' ? [1440, 900] : [390, 844])
    const site = siteProfiles.has(p.key) && !appProfiles.includes(p.key)
    PROFILES[p.key] = {
      key: p.key,
      label: p.label.split(' · ')[0] ?? p.label,
      long: p.label,
      plat: p.platform,
      icon: iconOf(p.platform, size, site),
      size,
    }
  }
  PROF_KEYS = appProfiles.length ? appProfiles : model.profiles.map((p) => p.key)

  RUNS = model.runs.map((r, i) => {
    const d = new Date(r.started)
    const ms = r.finished ? Date.parse(r.finished) - Date.parse(r.started) : 0
    const flowsFailed = r.flows.some((f) => f.result === 'failed')
    const res: Res =
      r.result === 'failed' || flowsFailed ? 'fail' : r.result === 'ok' ? 'pass' : 'warn'
    const word = RESULT_WORD[r.result] ?? r.result
    return {
      n: i + 1,
      id: r.id,
      date: d.toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' }),
      at: d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hour12: false }),
      plat: (['ios', 'android', 'web'].includes(r.platform) ? r.platform : 'web') as Plat,
      prof: r.profile ?? '',
      res,
      word,
      // A run cut off by a kill -9 or a crash has no end time.
      dur: r.finished
        ? `${duration(ms)}${r.result === 'interrupted' ? ' · interrupted' : ''}`
        : word,
      sha: Object.fromEntries(r.commits.map((c) => [c.repo, c.commit.slice(0, 7)])),
      dirty: r.commits.some((c) => c.dirty),
      flows: r.flows,
    }
  })

  SC = {}
  for (const s of model.screens)
    SC[s.key] = {
      key: s.key,
      t: s.target,
      kind: kindOf.get(s.target) ?? 'app',
      title: s.title,
      name: s.name,
      profiles: s.profiles,
    }
  SCREEN_NAMES = model.screens.map((s) => s.key)

  const targetOrder = model.targets.map((t) => t.name)
  FLOWS = model.flows.map((f) => ({
    id: f.name,
    t: f.targets,
    cat: f.category,
    title: f.title,
    d: f.description ?? '',
    cross: f.targets.filter((t) => kindOf.get(t) !== 'backend').length > 1,
  }))
  const firstStep = (f: Flow) => Math.min(...f.t.map((t) => targetOrder.indexOf(t)))
  CATEGORIES = [...new Set(FLOWS.map((f) => f.cat))].sort((a, b) => {
    const fa = FLOWS.filter((f) => f.cat === a)
    const fb = FLOWS.filter((f) => f.cat === b)
    return Math.min(...fa.map(firstStep)) - Math.min(...fb.map(firstStep)) || a.localeCompare(b)
  })

  ACCEPTED = new Set(model.accepted.map((a) => `${a.screen}|${a.profile}|${a.image}`))
  // A change is accepted by a row from its own run (the same look accepted in an
  // earlier run does not decide a later change); a row from before runs were kept counts for any.
  ACCEPTED_IN = new Set(
    model.accepted.map((a) => `${a.screen}|${a.profile}|${a.image}|${a.run ?? '*'}`),
  )
  CHANGES = model.changes.map((c) => {
    const label = model.labels
      .filter(
        (l) =>
          l.screen === c.screen && l.profile === c.profile && l.from === c.from && l.to === c.to,
      )
      .at(-1)
    const share = /^(\d+)% of the text/.exec(c.sentences[0] ?? '')
    const pct = share ? Number(share[1]) : undefined
    const related = c.related ?? []
    const regions = c.changed + c.moved
    const what =
      c.sentences.join(' · ') || `${regions} area${regions === 1 ? '' : 's'} of pixels changed`
    // Compared with the accepted capture (spec 6.8), not with the run before: said once.
    const reason =
      c.kind === 'changed'
        ? c.sinceAccepted
          ? `Differs from what was accepted in run ${runOrder(model, c.from) + 1}: ${what}`
          : what
        : c.kind === 'masked'
          ? 'Only masked areas changed, so nothing is reported.'
          : c.kind === 'new'
            ? 'First seen in this run.'
            : c.kind === 'gone'
              ? 'No flow reached it in this run.'
              : c.kind === 'renamed'
                ? `Probably ${related[0] ?? 'another screen'} under a new name. ${c.sentences.join(' ')}`
                : c.kind === 'merge'
                  ? `Possibly ${related.join(', ')} merged into one. ${c.sentences.join(' ')}`
                  : `Possibly split into ${related.join(', ')}. ${c.sentences.join(' ')}`
    return {
      id: c.id,
      run: runOrder(model, c.to) + 1,
      prev: runOrder(model, c.from) + 1,
      screen: c.screen,
      kind: c.kind,
      prof: c.profile,
      label: label?.verdict ?? null,
      ...(label ? { labelReason: label.reason, labelBy: label.by, labelAt: label.at } : {}),
      px: null,
      reason,
      sentences: c.sentences,
      flows: c.flows,
      raw: c,
      ...(c.kind === 'merge' ? { sources: related, overlap: pct } : {}),
      ...(c.kind === 'split' ? { source: c.screen, parts: related, overlap: pct } : {}),
      ...(c.kind === 'renamed' ? { from: related[0], sim: pct } : {}),
    } as Change
  })
}

export const flowById = (id: string): Flow =>
  FLOWS.find((f) => f.id === id) ?? { id, t: [], cat: '', title: id, d: '', cross: false }
export const runAt = (n: number): Run | undefined => RUNS[n - 1]
export const runId = (n: number): string => RUNS[n - 1]?.id ?? ''
export const runNo = (id: string): number => RUNS.findIndex((r) => r.id === id) + 1

export const KINDS: Record<Kind, string> = {
  new: 'new',
  changed: 'changed',
  gone: 'gone',
  merge: 'possible merge',
  split: 'possible split',
  renamed: 'renamed',
  masked: 'masked',
}

/* ---------- screens and captures ---------- */
export const isSite = (n: string): boolean => SC[n]?.kind === 'site'
/** The profile a screen is shown on: the picked one, or a site's own. */
export function profFor(n: string, prof: ProfKey): ProfKey {
  const s = SC[n]
  if (s?.kind !== 'site' || s.profiles.includes(prof)) return prof
  return s.profiles[0] ?? prof
}
/** The screen's latest capture at or before run n. */
export function capAt(n: string, run: number, prof: ProfKey): Capture | undefined {
  const id = runId(run)
  return id ? latestCapture(M, n, profFor(n, prof), id) : undefined
}
export function exists(n: string, run: number, prof: ProfKey): boolean {
  return !!capAt(n, run, prof)
}
/** How many runs old the capture shown at run n is. */
export function ageAt(n: string, run: number, prof: ProfKey): number | undefined {
  const c = capAt(n, run, prof)
  return c ? runsAgo(M, c.run, runId(run)) : undefined
}
export const thumbUrl = (hash: string): string => `thumbs/${hash}.webp`
export const imageUrl = (hash: string): string =>
  `objects/${hash}.${PNG.has(hash) ? 'png' : 'webp'}`
/** The screenshot size of a profile, in pixels. */
export function sizeOf(n: string, prof: ProfKey): [number, number] {
  return PROFILES[profFor(n, prof)]?.size ?? [390, 844]
}

/* ---------- coverage: routes no step reached ---------- */
export interface Unvisited {
  id: string // the map node's id
  target: Target
  route: string
}
/** The listed routes that no step of the runs up to run n reached on this app profile. */
export function unvisitedAt(run: number, prof: ProfKey): Unvisited[] {
  const out: Unvisited[] = []
  for (const c of M.coverage ?? [])
    for (const r of c.routes) {
      const seen = r.reached.some((x) => x.profile === prof && runNo(x.run) <= run)
      if (!seen) out.push({ id: `route:${c.target}${r.route}`, target: c.target, route: r.route })
    }
  return out
}

/* ---------- flows ---------- */
export type Step = [string, string | null]
function visit(id: string, run: number, prof: ProfKey): Visit | undefined {
  const rid = runId(run)
  return rid ? visitAt(M, id, prof, rid) : undefined
}
/** The flow's run at or before run n on this profile: the run number, or 0 when none. */
export function flowRunAt(id: string, run: number, prof: ProfKey): number {
  const v = visit(id, run, prof)
  return v ? runNo(v.run) : 0
}
/** The screens the flow reached, in order (repeats of one screen in a row collapse). */
export function flowSteps(id: string, run: number, prof: ProfKey): Step[] {
  const v = visit(id, run, prof)
  if (!v) return []
  return visitScreens(v).map((s) => [s.screen, `step ${s.step}`])
}
export function flowScreens(id: string, run: number, prof: ProfKey): string[] {
  return [...new Set(flowSteps(id, run, prof).map((s) => s[0]))]
}
export function flowsThrough(screen: string, run: number, prof: ProfKey): Flow[] {
  return FLOWS.filter((f) => flowSteps(f.id, run, prof).some((s) => s[0] === screen))
}
/** A backend step as its marker shows it: what it is for, what it asked, and how it went. */
export interface HookStep {
  target: string
  step: number
  result: string
  ms: number
  request?: string // absent in runs from before Trazo kept it
  note?: string
  error?: string
}
/** Backend steps between two screens of a flow: drawn as small markers on the arrow. */
export function hooksOf(id: string, run: number, prof: ProfKey): Map<string, HookStep[]> {
  const v = visit(id, run, prof)
  const out = new Map<string, HookStep[]>()
  if (!v) return out
  let prev: string | undefined
  let pending: HookStep[] = []
  for (const it of v.items) {
    if (it.platform === 'backend') {
      pending.push({
        target: it.target,
        step: it.step,
        result: it.result,
        ms: it.ms,
        ...(it.request ? { request: it.request } : {}),
        ...(it.note ? { note: it.note } : {}),
        ...(it.error ? { error: it.error } : {}),
      })
      continue
    }
    if (!it.screen || it.result !== 'ok') continue
    if (it.screen === prev) continue
    if (prev && pending.length) out.set(`${prev}>${it.screen}`, pending)
    pending = []
    prev = it.screen
  }
  return out
}
/** One flow's result in run n. */
export function flowResult(
  flowId: string,
  run: number,
): { r: Res; word: string; s: string; note: string } {
  const r = runAt(run)
  const f = r?.flows.find((x) => x.name === flowId)
  if (!r || !f) return { r: 'skip', word: 'not run', s: '', note: '' }
  const res: Res = f.result === 'ok' ? 'pass' : f.result === 'failed' ? 'fail' : 'warn'
  const word = RESULT_WORD[f.result] ?? f.result
  let note =
    f.result === 'interrupted'
      ? 'stopped before the end; the steps it did are kept'
      : f.result === 'running'
        ? 'still running'
        : ''
  if (res === 'fail') {
    const v = M.visits.find((x) => x.run === r.id && x.flow === flowId)
    const bad = v?.items.find((i) => i.result === 'failed')
    if (bad) note = `step ${bad.step}: ${bad.error ?? 'failed'}`
  }
  return { r: res, word, s: duration(f.ms), note }
}
/** The latest run of a platform at or before run n, or 0. */
export function lastRunOf(plat: Plat, upTo: number): number {
  for (let i = upTo; i >= 1; i--) if (RUNS[i - 1]?.plat === plat) return i
  return 0
}
/** Edges the flows take at run n: a>b with the flows that use it. */
export function edgesAt(run: number, prof: ProfKey) {
  const E = new Map<string, { a: string; b: string; cross: boolean; flows: Set<string> }>()
  for (const f of FLOWS) {
    const st = flowSteps(f.id, run, prof)
    for (let i = 0; i < st.length - 1; i++) {
      const a = (st[i] as Step)[0]
      const b = (st[i + 1] as Step)[0]
      if (a === b) continue
      const k = `${a}>${b}`
      let e = E.get(k)
      if (!e) {
        e = { a, b, cross: SC[a]?.t !== SC[b]?.t, flows: new Set() }
        E.set(k, e)
      }
      e.flows.add(f.id)
    }
  }
  return E
}

/* ---------- changes ---------- */
/** A change shows on a profile: its own, or a site's change in a run of that app profile. */
export function profMatch(c: Change, prof: ProfKey | 'any'): boolean {
  if (prof === 'any' || c.prof === prof) return true
  return isSite(c.screen) && runAt(c.run)?.prof === prof
}
export function changesBetween(
  from: number,
  to: number,
  prof: ProfKey | 'any',
  opt: { masked?: boolean } = {},
): Change[] {
  return CHANGES.filter(
    (c) => c.run > from && c.run <= to && profMatch(c, prof) && (opt.masked || c.kind !== 'masked'),
  )
}
export function changeFor(screen: string, from: number, to: number, prof: ProfKey): Change[] {
  return changesBetween(from, to, prof, { masked: true }).filter(
    (c) =>
      c.screen === screen ||
      c.sources?.includes(screen) ||
      c.parts?.includes(screen) ||
      c.source === screen ||
      c.from === screen,
  )
}
export function lastChangeRun(screen: string, upTo: number, prof: ProfKey): number {
  let r = 0
  for (const c of CHANGES)
    if (
      c.run <= upTo &&
      c.kind !== 'masked' &&
      profMatch(c, prof) &&
      (c.screen === screen || (c.parts ?? []).includes(screen))
    )
      r = Math.max(r, c.run)
  if (r) return r
  const first = M.captures.find((c) => c.screen === screen && c.profile === profFor(screen, prof))
  return first ? runNo(first.run) : 1
}
export const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))

/* ---------- decisions: only a person accepts, and only in the local viewer (spec 6.8) ---------- */
/**
 * What accepting a change accepts: the screen's capture in the later run (for a possible split,
 * each new part's). A screen that is gone has no capture to accept: it is labeled instead.
 */
export function acceptTargets(c: Change): { screen: string; profile: string; image?: string }[] {
  if (c.kind === 'masked' || c.kind === 'gone') return []
  const to = runId(c.run)
  const one = (screen: string, image?: string) =>
    M.captures.some((x) => x.screen === screen && x.profile === c.prof && x.run === to)
      ? [{ screen, profile: c.prof, ...(image ? { image } : {}) }]
      : []
  if (c.kind === 'split') return (c.parts ?? []).flatMap((p) => one(p))
  return one(c.screen, c.raw.after)
}
/** Accepted: each screen it accepts has a capture from the later run among the accepted ones. */
export function isAccepted(c: Change): boolean {
  const T = acceptTargets(c)
  const to = runId(c.run)
  return (
    T.length > 0 &&
    T.every((t) =>
      M.captures.some(
        (x) =>
          x.screen === t.screen &&
          x.profile === t.profile &&
          x.run === to &&
          acceptedIn(t.screen, t.profile, x.image, to),
      ),
    )
  )
}
/**
 * Any of its screens accepted. Accept writes every part in one transaction, so this differs from
 * `isAccepted` only for a store written before that; undo is offered so it can be cleared.
 */
export function isPartlyAccepted(c: Change): boolean {
  const to = runId(c.run)
  return acceptTargets(c).some((t) =>
    M.captures.some(
      (x) =>
        x.screen === t.screen &&
        x.profile === t.profile &&
        x.run === to &&
        acceptedIn(t.screen, t.profile, x.image, to),
    ),
  )
}
/** Whether a person accepted this very screenshot of the screen on that profile. */
export const isAcceptedImage = (screen: string, profile: string, image: string): boolean =>
  ACCEPTED.has(`${screen}|${profile}|${image}`)
/** The run numbers this look was accepted from (empty for rows that do not name their run). */
export const acceptedFrom = (screen: string, profile: string, image: string): number[] => [
  ...new Set(
    M.accepted
      .filter((a) => a.screen === screen && a.profile === profile && a.image === image && a.run)
      .map((a) => runNo(a.run as string))
      .filter((n) => n > 0),
  ),
]
/**
 * The landmarks the arrival check uses for a screen on a profile (spec 6.4): a step that lists
 * some uses its own (`flow`: the first flow's list, and how many other flows list some); a step
 * that lists none uses those kept with the latest accepted capture (`accepted`), or none.
 */
export function landmarksFor(
  screen: string,
  profile: string,
): {
  flow?: { flow: string; others: number; items: Landmark[] }
  accepted?: { run: number; items: Landmark[] }
} {
  const own = M.screens.find((x) => x.key === screen)?.landmarks
  const last = M.accepted.filter((a) => a.screen === screen && a.profile === profile).at(-1)
  return {
    ...(own ? { flow: { flow: own.flow, others: own.others ?? 0, items: own.items } } : {}),
    ...(last?.landmarks?.length
      ? { accepted: { run: last.run ? runNo(last.run) : 0, items: last.landmarks } }
      : {}),
  }
}
/** A landmark as one line of text. */
export const landmarkText = (l: Landmark): string =>
  typeof l === 'string'
    ? `"${l}"`
    : 'contains' in l
      ? `a text with "${l.contains}"`
      : 'id' in l
        ? `id ${l.id}${l.text ? ` "${l.text}"` : ''}`
        : `"${l.text}"`
export const canAccept = (c: Change): boolean => !M.readOnly && acceptTargets(c).length > 0
/**
 * A person's decision: accepted, or a label a person gave (an agent's label is advice, not a
 * decision). Masked changes need none.
 */
export function decisionOf(c: Change): 'accepted' | 'bug' | 'intended' | null {
  if (isAccepted(c)) return 'accepted'
  if (c.label && c.labelBy === 'person') return c.label
  return null
}
export const isOpen = (c: Change): boolean => c.kind !== 'masked' && !decisionOf(c)

/**
 * The commits recorded with the runs after `from`, up to `to`, where a repo moved, each with the
 * commits between it and the repo's commit in the run before (from `git log` at build time).
 */
export function commitsBetween(from: number, to: number) {
  const out: {
    run: number
    repo: string
    sha: string
    s: string
    log: { id: string; subject: string }[]
    note?: string
  }[] = []
  for (let r = from + 1; r <= to; r++) {
    const run = M.runs[r - 1]
    const before = M.runs[r - 2]
    if (!run) continue
    for (const c of run.commits) {
      const prev = before?.commits.find((x) => x.repo === c.repo)
      if (prev && prev.commit === c.commit && prev.dirty === c.dirty) continue
      const log =
        prev && prev.commit !== c.commit
          ? M.log?.find((l) => l.repo === c.repo && l.from === prev.commit && l.to === c.commit)
          : undefined
      out.push({
        run: r,
        repo: c.repo,
        sha: c.commit.slice(0, 7),
        s: `${c.branch ?? ''}${c.dirty ? ' · with uncommitted changes' : ''}`,
        log: log?.commits ?? [],
        ...(log?.error ? { note: log.error } : {}),
      })
    }
  }
  return out
}

export const platWord = (p: Plat): string => PLAT_WORD[p]
