// What changed between consecutive captures of each screen and profile (spec 6.6, 6.7).
// Pixel and tree diffs are cached in the store's objects, keyed by both captures, so a rebuild
// does not redo them. Renames, merges and splits are computed on every build and never stored.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { diffScreen, isBaseline, type Load, matchFlow, type ScreenCapture } from '@trazo/diff'
import { objectPath } from '@trazo/store'
import { putFile, putImage } from './objects.ts'
import type { Capture, ModelChange, Visit } from './types.ts'

type Rect = [number, number, number, number]

/** A capture with what the diffs need. */
export interface Shot extends Capture {
  flowRun: number
  /** the run's app profile: a site's data comes from the app that ran with it */
  app: string
  target: string
  name: string
  masks: Rect[]
  replaces: string[]
  platform: string // the step's: ios, android, or web (sites too)
}

export interface ChangesInput {
  runs: string[] // time order
  shots: Shot[] // store order: run, flow run, step
  visits: Visit[]
  flowResult(run: string, flow: string): string | undefined
  load: Load
  dir: string // the store, for the cache
  cache: boolean
}

interface Summary {
  sentences: string[]
  changed: number
  moved: number
  sizeChanged: boolean
  highlight?: string
}

const empty = (s: Summary) =>
  s.sentences.length === 0 && s.changed === 0 && s.moved === 0 && !s.sizeChanged

const capture = (s: Shot): ScreenCapture => ({
  target: s.target,
  screen: s.name,
  image: s.image,
  tree: s.tree ?? '',
  masks: s.masks,
  replaces: s.replaces,
  platform: s.platform,
})

/** Part of the cache key: raise it when `@trazo/diff` changes what it says, so old entries are redone. */
const DIFF_VERSION = 6

/** One screen's diff, from the cache when both captures were compared before. */
async function summary(a: Shot, b: Shot, input: ChangesInput): Promise<Summary> {
  if (!a.tree || !b.tree)
    return { sentences: [], changed: a.image === b.image ? 0 : 1, moved: 0, sizeChanged: false }
  const key = createHash('sha256')
    .update(JSON.stringify([DIFF_VERSION, a.image, a.tree, a.masks, b.image, b.tree, b.masks]))
    .digest('hex')
  const path = objectPath(input.dir, key, 'diff.json')
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')) as Summary
  const d = await diffScreen(capture(a), capture(b), input.load)
  const s: Summary = {
    sentences: d.sentences,
    changed: d.pixels.changed.length,
    moved: d.pixels.moved.length,
    sizeChanged: d.pixels.sizeChanged,
  }
  if (!empty(s) && input.cache) s.highlight = await putImage(input.dir, d.pixels.highlight)
  if (input.cache) putFile(input.dir, new TextEncoder().encode(JSON.stringify(s)), 'diff.json', key)
  return s
}

/** Runs `f` over the items, a few at a time. */
async function pool<T, R>(items: T[], n: number, f: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await f(items[i] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker))
  return out
}

/**
 * The visits of one screen in one flow run: consecutive steps on the same screen are one visit
 * (the last is kept, as the flow diff does), numbered from 1 so the same visit can be compared
 * across runs.
 */
function numbered(shots: Shot[]): Map<string, (Shot & { visit: number })[]> {
  const byFlowRun = new Map<number, Shot[]>()
  for (const s of shots) {
    const list = byFlowRun.get(s.flowRun) ?? []
    list.push(s)
    byFlowRun.set(s.flowRun, list)
  }
  const out = new Map<string, (Shot & { visit: number })[]>()
  for (const list of byFlowRun.values()) {
    const counts = new Map<string, number>()
    list.forEach((s, i) => {
      const k = `${s.screen}|${s.profile}|${s.app}`
      const next = list[i + 1]
      if (next && next.screen === s.screen && next.profile === s.profile) return
      const visit = (counts.get(k) ?? 0) + 1
      counts.set(k, visit)
      const all = out.get(k) ?? []
      all.push({ ...s, visit })
      out.set(k, all)
    })
  }
  return out
}

/** A screen's accepted capture, as the model's decisions list it. */
export interface AcceptedCapture {
  screen: string // target/name
  profile: string
  image: string
  tree: string // '' when the row has none
  run?: string
}

/**
 * Spec 6.8: new captures are compared with the accepted one. For each screen and profile whose
 * newest accepted capture (the last row) has a later capture, the changes after the acceptance
 * (`changed` and `masked`, unless someone labeled them) are dropped, and one `changed` change
 * from the accepted run to the newest run is added when the newest capture has a pixel region
 * against the accepted one: the same rule as `trazo why`'s "differs".
 */
export async function sinceAccepted(
  base: ModelChange[],
  accepted: AcceptedCapture[],
  labeled: (c: ModelChange) => boolean,
  input: Pick<ChangesInput, 'runs' | 'shots' | 'load' | 'dir' | 'cache'>,
): Promise<ModelChange[]> {
  const order = new Map(input.runs.map((r, i) => [r, i]))
  const at = (run: string) => order.get(run) ?? -1
  const latest = new Map<string, AcceptedCapture>()
  for (const a of accepted) latest.set(`${a.screen}|${a.profile}`, a)
  const changes = new Map(base.map((c) => [c.id, c]))
  // A loading, error or not-found capture is never the newest one compared with the accepted (spec 6.5).
  const visits = [...numbered(input.shots).values()].flat().filter((s) => isBaseline(s.status))
  for (const a of latest.values()) {
    if (!a.tree) continue
    const list = visits.filter((s) => s.screen === a.screen && s.profile === a.profile)
    // A row from before acceptances kept their run: the last run that still looked like it.
    const run = a.run ?? list.filter((s) => s.image === a.image).at(-1)?.run
    const was = list.find((s) => s.run === run && s.image === a.image)
    if (run === undefined || !was) continue
    // A site's data comes from the app that ran with it: compare within that app profile. In
    // the newest run, the same visit of the same flow, else its first visit (as `trazo why`).
    const mine = list.filter((s) => s.app === was.app)
    const last = mine.reduce((r, s) => (at(s.run) > at(r) ? s.run : r), run)
    const inLast = mine.filter((s) => s.run === last)
    const newest = inLast.find((s) => s.flow === was.flow && s.visit === was.visit) ?? inLast[0]
    if (!newest || at(newest.run) <= at(run)) continue
    for (const [id, c] of changes)
      if (
        c.screen === a.screen &&
        c.profile === a.profile &&
        (c.kind === 'changed' || c.kind === 'masked') &&
        at(c.from) >= at(run) &&
        !labeled(c)
      )
        changes.delete(id)
    if (newest.image === a.image) continue
    const s = await summary(was, newest, input as ChangesInput)
    if (s.changed === 0 && s.moved === 0 && !s.sizeChanged) continue
    const id = `${a.screen}|${a.profile}|${run}|${newest.run}`
    changes.set(id, {
      id,
      screen: a.screen,
      profile: a.profile,
      from: run,
      to: newest.run,
      kind: 'changed',
      sentences: s.sentences,
      changed: s.changed,
      moved: s.moved,
      ...(s.highlight ? { highlight: s.highlight } : {}),
      before: was.image,
      after: newest.image,
      flows: [newest.flow],
      sinceAccepted: true,
    })
  }
  return [...changes.values()].sort(
    (x, y) => at(x.to) - at(y.to) || x.screen.localeCompare(y.screen),
  )
}

export async function computeChanges(input: ChangesInput): Promise<ModelChange[]> {
  const order = new Map(input.runs.map((r, i) => [r, i]))
  const at = (run: string) => order.get(run) ?? -1
  const changes = new Map<string, ModelChange>()
  const add = (c: Omit<ModelChange, 'id'>) => {
    const id = `${c.screen}|${c.profile}|${c.from}|${c.to}`
    if (!changes.has(id)) changes.set(id, { id, ...c })
  }

  // 1. Changed: consecutive runs that captured the screen, the same visit of the same flow. A
  // site screen is compared within runs of the same app profile: its data comes from that app.
  // A loading, error or not-found capture is never a baseline and is not diffed (spec 6.5): it is left out,
  // so the capture before it is compared with the one after. Visits are numbered with it first,
  // so a visit keeps its number across runs.
  const visits = numbered(input.shots)
  type Pair = { key: string; a: Shot; b: Shot }
  const pairs: { key: string; from: string; to: string; list: Pair[] }[] = []
  for (const [key, all] of visits) {
    const list = all.filter((s) => isBaseline(s.status))
    const runs = [...new Set(list.map((s) => s.run))].sort((x, y) => at(x) - at(y))
    for (let i = 0; i + 1 < runs.length; i++) {
      const [ra, rb] = [runs[i] as string, runs[i + 1] as string]
      const A = list.filter((s) => s.run === ra)
      const B = list.filter((s) => s.run === rb)
      let matched: Pair[] = B.flatMap((b) => {
        const a = A.find((x) => x.flow === b.flow && x.visit === b.visit)
        return a ? [{ key, a, b }] : []
      })
      // No visit in common (other flows reached it): compare the last capture of each run.
      if (matched.length === 0)
        matched = [{ key, a: A[A.length - 1] as Shot, b: B[B.length - 1] as Shot }]
      const differ = matched.filter((p) => p.a.image !== p.b.image || p.a.tree !== p.b.tree)
      if (differ.length > 0) pairs.push({ key, from: ra, to: rb, list: differ })
    }
  }
  const summaries = await pool(
    pairs.flatMap((p) => p.list),
    4,
    (p) => summary(p.a, p.b, input),
  )
  let k = 0
  for (const p of pairs) {
    const done = p.list.map((pair) => ({ pair, s: summaries[k++] as Summary }))
    const real = done.filter((d) => !empty(d.s))
    const [screen, profile] = p.key.split('|') as [string, string]
    if (real.length === 0) {
      // The pixels differ only under masks (a clock, a date): shown as masked, never reviewed.
      if (done.some((d) => d.pair.a.masks.length + d.pair.b.masks.length > 0))
        add({
          screen,
          profile,
          from: p.from,
          to: p.to,
          kind: 'masked',
          sentences: [],
          changed: 0,
          moved: 0,
          before: done[0]?.pair.a.image as string,
          after: done[0]?.pair.b.image as string,
          flows: [...new Set(done.map((d) => d.pair.b.flow))],
        })
      continue
    }
    const top = real.reduce((x, y) => (y.s.changed + y.s.moved > x.s.changed + x.s.moved ? y : x))
    add({
      screen,
      profile,
      from: p.from,
      to: p.to,
      kind: 'changed',
      sentences: [...new Set(real.flatMap((d) => d.s.sentences))],
      changed: top.s.changed,
      moved: top.s.moved,
      ...(top.s.highlight ? { highlight: top.s.highlight } : {}),
      before: top.pair.a.image,
      after: top.pair.b.image,
      flows: [...new Set(real.map((d) => d.pair.b.flow))],
    })
  }

  // 2. New and gone, per flow and app profile: what a flow reached that it did not before.
  const firstRun = new Map<string, number>() // screen|profile → its first capture's run
  const runsOf = new Map<string, Set<string>>() // screen|profile → runs that captured it
  for (const s of input.shots) {
    const key = `${s.screen}|${s.profile}`
    if (!firstRun.has(key)) firstRun.set(key, at(s.run))
    const set = runsOf.get(key) ?? new Set()
    set.add(s.run)
    runsOf.set(key, set)
  }
  const shotsOf = new Map<string, Shot[]>() // run|flow → its shots in order
  for (const s of input.shots) {
    const key = `${s.run}|${s.flow}`
    const list = shotsOf.get(key) ?? []
    list.push(s)
    shotsOf.set(key, list)
  }
  const byFlow = new Map<string, Visit[]>()
  for (const v of input.visits) {
    const key = `${v.flow}|${v.profile}`
    const list = byFlow.get(key) ?? []
    list.push(v)
    byFlow.set(key, list)
  }
  const explained: { flowPairs: [Visit, Visit][] } = { flowPairs: [] }
  for (const list of byFlow.values()) {
    list.sort((x, y) => at(x.run) - at(y.run))
    for (let i = 0; i + 1 < list.length; i++) {
      const [va, vb] = [list[i] as Visit, list[i + 1] as Visit]
      const sa = shotsOf.get(`${va.run}|${va.flow}`) ?? []
      const sb = shotsOf.get(`${vb.run}|${vb.flow}`) ?? []
      const keysA = new Set(sa.map((s) => `${s.screen}|${s.profile}`))
      const keysB = new Set(sb.map((s) => `${s.screen}|${s.profile}`))
      let added = 0
      let removed = 0
      for (const s of sb) {
        const key = `${s.screen}|${s.profile}`
        if (keysA.has(key)) continue
        added++
        if ((firstRun.get(key) ?? 0) < at(vb.run)) continue // seen before, in some flow
        add({
          screen: s.screen,
          profile: s.profile,
          from: va.run,
          to: vb.run,
          kind: 'new',
          sentences: [],
          changed: 0,
          moved: 0,
          after: s.image,
          flows: [vb.flow],
        })
      }
      // A flow that failed in the later run stopped early: what it did not reach is not gone.
      const finished = input.flowResult(vb.run, vb.flow) === 'ok'
      for (const s of sa) {
        const key = `${s.screen}|${s.profile}`
        if (keysB.has(key)) continue
        removed++
        if (!finished || runsOf.get(key)?.has(vb.run)) continue
        add({
          screen: s.screen,
          profile: s.profile,
          from: va.run,
          to: vb.run,
          kind: 'gone',
          sentences: [],
          changed: 0,
          moved: 0,
          before: s.image,
          flows: [va.flow],
        })
      }
      if (added > 0 && removed > 0 && finished) explained.flowPairs.push([va, vb])
    }
  }

  // 3. Renamed, possible merge and split, only where screens both left and came. The screens in
  // both runs were compared in 1, so this only matches: `diffFlow` would redo their pixel diffs.
  const drop = (screen: string, profile: string, to: string, kinds: string[]) => {
    for (const [id, c] of changes)
      if (c.screen === screen && c.profile === profile && c.to === to && kinds.includes(c.kind))
        changes.delete(id)
  }
  for (const [va, vb] of explained.flowPairs) {
    const named = (v: Visit) =>
      (shotsOf.get(`${v.run}|${v.flow}`) ?? []).filter((s) => s.tree && isBaseline(s.status))
    const sa = named(va)
    const sb = named(vb)
    const back = new Map<ScreenCapture, Shot>()
    const caps = (list: Shot[]) =>
      list.map((s) => {
        const c = capture(s)
        back.set(c, s)
        return c
      })
    const items = await matchFlow(caps(sa), caps(sb), input.load)
    for (const it of items) {
      if (it.kind !== 'renamed' && it.kind !== 'possible-merge' && it.kind !== 'possible-split')
        continue
      const as = (Array.isArray(it.a) ? it.a : [it.a]).map((c) => back.get(c) as Shot)
      const bs = (Array.isArray(it.b) ? it.b : [it.b]).map((c) => back.get(c) as Shot)
      for (const a of as) drop(a.screen, a.profile, vb.run, ['gone'])
      for (const b of bs) drop(b.screen, b.profile, vb.run, ['new'])
      const split = it.kind === 'possible-split'
      const main = (split ? as[0] : bs[0]) as Shot
      add({
        screen: main.screen,
        profile: main.profile,
        from: va.run,
        to: vb.run,
        kind: it.kind === 'renamed' ? 'renamed' : split ? 'split' : 'merge',
        sentences: [`${Math.round(it.similarity * 100)}% of the text is shared`],
        changed: 0,
        moved: 0,
        before: (as[0] as Shot).image,
        after: (bs[0] as Shot).image,
        related: (split ? bs : as).map((s) => s.screen),
        flows: [vb.flow],
      })
    }
  }

  return [...changes.values()].sort(
    (x, y) => at(x.to) - at(y.to) || x.screen.localeCompare(y.screen),
  )
}
