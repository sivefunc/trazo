// What the reading commands share: the config and store, screen names, and a screen's visits.

import type { ScreenCapture } from '@trazo/diff'
import { type Config, ConfigError, loadConfig, selectEnvironment } from '@trazo/format'
import { type CaptureRow, openStore, type StepRow, type Store } from '@trazo/store'
import { UsageError } from './output.ts'
import { findConfig } from './validate.ts'

export interface Opened {
  config: Config // as the environment sees it: its targets, and `store` its own folder
  store: Store
}

/**
 * The config (from `--config` or found upward) and the store of one environment (`--env`, else
 * the default): each environment has its own store folder, so a reading command takes `--env`
 * too. Its values are not read: reading the store needs no secret.
 */
export function open(given: string | undefined, cwd: string, env?: string): Opened {
  const path = findConfig(given, cwd)
  let config: Config
  try {
    config = loadConfig(path)
  } catch (e) {
    if (e instanceof ConfigError) throw new UsageError(e.message)
    throw e
  }
  let selected: ReturnType<typeof selectEnvironment>
  try {
    selected = selectEnvironment(config, env)
  } catch (e) {
    throw new UsageError((e as Error).message)
  }
  if (selected.notice) process.stderr.write(`${selected.notice}\n`)
  return { config: selected.config, store: openStore(selected.storeDir) }
}

/** `target/name` → its parts. */
export function screenName(value: string | undefined): { target: string; screen: string } {
  const m = value === undefined ? null : /^([^/\s]+)\/(\S+)$/.exec(value)
  if (!m) throw new UsageError('Name the screen as `target/name`, for example `mobile/home`.')
  return { target: m[1] as string, screen: m[2] as string }
}

export function positiveInt(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`--${flag} takes a whole number from 1.`)
  return n
}

/** A step that can be diffed: it passed, names a screen, and has a screenshot and a tree. */
export function toCapture(s: StepRow): ScreenCapture | undefined {
  if (s.result !== 'ok' || !s.screen || !s.image || !s.tree) return undefined
  return {
    target: s.target,
    screen: s.screen,
    image: s.image,
    tree: s.tree,
    masks: s.masks,
    replaces: s.replaces,
    platform: s.platform,
  }
}

/**
 * One visit of a screen in one flow run. Consecutive steps on the same screen are one visit (the
 * last of them is kept, as the flow diff does). `visit` counts from 1 within the flow run, so the
 * same visit of the same flow can be compared across runs.
 */
export interface Visit {
  row: CaptureRow
  flow: string // the flow that was run
  visit: number
}

/** Every visit of a screen, oldest run first; `profile` narrows it to one profile. */
export function visitsOf(store: Store, target: string, screen: string, profile?: string): Visit[] {
  const runs = [...new Set(store.captures(target, screen, profile).map((c) => c.run))]
  const out: Visit[] = []
  for (const runId of runs) {
    const started = store.run(runId)?.started ?? ''
    const byFlowRun = new Map<number, StepRow[]>()
    for (const s of store.steps(runId)) {
      if (!s.screen) continue
      const list = byFlowRun.get(s.flowRun) ?? []
      list.push(s)
      byFlowRun.set(s.flowRun, list)
    }
    for (const steps of byFlowRun.values()) {
      const counts = new Map<string, number>()
      steps.forEach((s, i) => {
        const key = `${s.target}/${s.screen}/${s.profile}`
        const next = steps[i + 1]
        if (next && `${next.target}/${next.screen}/${next.profile}` === key) return
        const visit = (counts.get(key) ?? 0) + 1
        counts.set(key, visit)
        if (s.target !== target || s.screen !== screen || !s.image) return
        if (profile !== undefined && s.profile !== profile) return
        out.push({ row: { ...s, started }, flow: s.runFlow, visit })
      })
    }
  }
  return out
}

/** The profiles a list of visits covers, in first-seen order. */
export function profilesOf(visits: Visit[]): string[] {
  return [...new Set(visits.map((v) => v.row.profile ?? ''))].filter(Boolean)
}

/** A diff with no pixel region: nothing changed, moved or resized. */
export function noRegion(d: {
  pixels: { changed: unknown[]; moved: unknown[]; sizeChanged: boolean }
}): boolean {
  return d.pixels.changed.length === 0 && d.pixels.moved.length === 0 && !d.pixels.sizeChanged
}

export function loader(store: Store): (hash: string) => Promise<Uint8Array> {
  return async (hash) => store.read(hash)
}
