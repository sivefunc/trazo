// Questions the app asks the model, answered the same way in Node (tests) and in the browser.
// Runs are compared by their place in `model.runs` (time order, every platform).

import type { Capture, Model, Visit } from './types.ts'

interface Index {
  order: Map<string, number>
  /** `screen|profile` → its captures, oldest run first */
  captures: Map<string, Capture[]>
  /** `flow|profile` → its visits, oldest run first */
  visits: Map<string, Visit[]>
}

const indexes = new WeakMap<Model, Index>()

function index(model: Model): Index {
  let ix = indexes.get(model)
  if (ix) return ix
  const order = new Map(model.runs.map((r, i) => [r.id, i]))
  const at = (run: string) => order.get(run) ?? -1
  const captures = new Map<string, Capture[]>()
  for (const c of model.captures) {
    const k = `${c.screen}|${c.profile}`
    const list = captures.get(k) ?? []
    list.push(c)
    captures.set(k, list)
  }
  for (const list of captures.values()) list.sort((a, b) => at(a.run) - at(b.run))
  const visits = new Map<string, Visit[]>()
  for (const v of model.visits) {
    const k = `${v.flow}|${v.profile}`
    const list = visits.get(k) ?? []
    list.push(v)
    visits.set(k, list)
  }
  for (const list of visits.values()) list.sort((a, b) => at(a.run) - at(b.run))
  ix = { order, captures, visits }
  indexes.set(model, ix)
  return ix
}

/** The run's place in time order; -1 when it is not in the model. */
export function runOrder(model: Model, run: string): number {
  return index(model).order.get(run) ?? -1
}

/** Every capture of a screen on one profile, oldest run first. */
export function capturesOf(model: Model, screen: string, profile: string): Capture[] {
  return index(model).captures.get(`${screen}|${profile}`) ?? []
}

/**
 * The screen's latest capture at or before the run, on one profile: the last one taken in the
 * latest run that took any. Undefined when the screen had no capture yet.
 */
export function latestCapture(
  model: Model,
  screen: string,
  profile: string,
  run: string,
): Capture | undefined {
  const at = runOrder(model, run)
  const list = capturesOf(model, screen, profile)
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i] as Capture
    if (runOrder(model, c.run) <= at) return c
  }
  return undefined
}

/** The screen's last capture taken in that very run, on one profile. */
export function latestIn(
  model: Model,
  screen: string,
  profile: string,
  run: string,
): Capture | undefined {
  return capturesOf(model, screen, profile)
    .filter((c) => c.run === run)
    .at(-1)
}

/**
 * How many runs of the capture's platform came after the capture's run, up to the run shown;
 * 0 = none (runs of other platforms do not age a capture).
 */
export function runsAgo(model: Model, captureRun: string, run: string): number {
  const from = runOrder(model, captureRun)
  const to = runOrder(model, run)
  const platform = model.runs.find((r) => r.id === captureRun)?.platform
  return model.runs.filter((r) => {
    const at = runOrder(model, r.id)
    return at > from && at <= to && r.platform === platform
  }).length
}

/** The flow's latest run at or before the run, with the app on this profile. */
export function visitAt(
  model: Model,
  flow: string,
  profile: string,
  run: string,
): Visit | undefined {
  const at = runOrder(model, run)
  const list = index(model).visits.get(`${flow}|${profile}`) ?? []
  for (let i = list.length - 1; i >= 0; i--) {
    const v = list[i] as Visit
    if (runOrder(model, v.run) <= at) return v
  }
  return undefined
}

/** The screens of a visit in the order the flow reached them; repeats of the same screen collapse. */
export function visitScreens(v: Visit): { screen: string; profile: string; step: number }[] {
  const out: { screen: string; profile: string; step: number }[] = []
  for (const it of v.items) {
    if (!it.screen || !it.profile || it.result !== 'ok') continue
    const last = out[out.length - 1]
    if (last && last.screen === it.screen) last.step = it.step
    else out.push({ screen: it.screen, profile: it.profile, step: it.step })
  }
  return out
}
