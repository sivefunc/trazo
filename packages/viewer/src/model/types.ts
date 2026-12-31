// The viewer's model: everything the app shows, built from the store, the config and the flow
// files. One JSON file; `serve` builds it on start, `publish` writes it next to the app.

import type { View } from '@trazo/format'

export interface Model {
  readOnly: boolean
  built: string // ISO time
  /** A published viewer's images that are PNG (`objects/<hash>.png`); every other one is WebP. */
  png?: string[]
  /** A published viewer whose export hid text with the config's `redact:` rules. */
  redacted?: boolean
  /** An export cut with `publishSince` (or `--since`): runs before it are left out. */
  since?: { at: string; run?: string }
  /** The config's `startView`: the first view when the address names none. */
  start?: View
  targets: { name: string; kind: 'app' | 'site' | 'backend'; title: string }[] // from flows.config.yaml
  /** from the steps' profiles; `size`: the screenshots' size in pixels, from the first one */
  profiles: {
    key: string
    platform: 'ios' | 'android' | 'web'
    label: string
    size?: [number, number]
  }[]
  runs: ModelRun[] // time order
  flows: {
    name: string
    title: string
    description?: string
    category: string
    targets: string[]
  }[]
  screens: {
    key: string // target/name
    target: string
    name: string
    title: string
    profiles: string[]
    /**
     * the landmarks a flow step lists for it (the first that lists any), that flow, and how many
     * other flows list some for it
     */
    landmarks?: { items: Landmark[]; flow: string; others: number }
  }[]
  captures: Capture[]
  visits: Visit[] // the order each flow visited screens, per run
  changes: ModelChange[]
  labels: {
    screen: string
    profile: string
    from: string
    to: string
    verdict: 'intended' | 'bug'
    reason: string
    by: string
    at: string
  }[]
  accepted: {
    screen: string
    profile: string
    image: string
    tree: string
    by: string
    at: string
    note?: string
    /** the run whose capture was accepted; absent in rows from before it was kept */
    run?: string
    /** the arrival check's landmarks taken from it when it was accepted */
    landmarks?: Landmark[]
  }[]
  /** the commits between the commits the runs recorded, per repo, from `git log` at build time */
  log: RepoLog[]
  /**
   * The routes of each app target that lists them (`screens:` in the config), and where each was
   * first reached per profile. A route with no entry for a profile is drawn as a gray placeholder.
   */
  coverage?: Coverage[]
}

/** A landmark as the flow format writes it: visible text, or `{ id }`. */
export type Landmark =
  string | { id: string; text?: string } | { text: string } | { contains: string }

export interface Coverage {
  target: string
  routes: {
    route: string // `/requests/[id]`
    /** per profile, the first run whose step reached it, and that step's screen (`target/name`) */
    reached: { profile: string; run: string; screen?: string }[]
  }[]
}

export interface RepoLog {
  repo: string
  from: string // full commit ids, as the runs recorded them
  to: string
  commits: { id: string; subject: string }[] // newest first
  error?: string // why the log is missing (git failed, the repo is gone)
}

export interface ModelRun {
  id: string
  started: string
  finished?: string
  platform: string
  /** The device profile of the run's app steps; site steps keep their own profile. */
  profile?: string
  /** ok, failed, interrupted (a signal, a kill -9, a crash), or running while its process lives. */
  result: string
  commits: { repo: string; commit: string; branch?: string; dirty: boolean }[]
  flows: { name: string; result: string; ms: number }[]
}

/** One step that named a screen and took a screenshot. `screen` is `target/name`. */
export interface Capture {
  screen: string
  profile: string
  run: string
  flow: string // the flow that was run
  step: number
  image: string
  tree?: string
  result: string
  ms: number
  url?: string
  error?: string
  /** what the capture shows, when not `ok`: `loading` and `error` are never diffed (spec 6.5) */
  status?: string
}

export interface VisitItem {
  target: string
  screen?: string // `target/name`; absent for a backend step or a step that names no screen
  profile?: string // the capture's profile: the run's app profile, or a site's own
  platform: string
  result: string
  step: number
  ms: number
  image?: string
  error?: string
  status?: string // when not `ok`
  notCaptured?: true // the step says `capture: false`: no image, on purpose
  request?: string // a backend step's request (`GET /path`, `run: <command>`); absent in runs from before it was kept
  note?: string // the step's `note:`
}

/** One flow in one run, every step in order. `profile` is the run's app profile. */
export interface Visit {
  run: string
  flow: string
  profile: string
  items: VisitItem[]
}

export type ChangeKind = 'new' | 'gone' | 'changed' | 'renamed' | 'merge' | 'split' | 'masked'

export interface ModelChange {
  id: string // `${screen}|${profile}|${from}|${to}`
  screen: string
  profile: string
  from: string // run ids: consecutive captures of this screen and profile
  to: string
  kind: ChangeKind
  sentences: string[] // from diffTrees
  changed: number // pixel regions
  moved: number
  highlight?: string // object hash of the highlight image
  before?: string // image hashes
  after?: string
  related?: string[] // renamed from / merged from / split into (screen keys), from matchFlow
  flows: string[] // the flows that showed it
  /**
   * The newest capture compared with the screen's accepted one (`from`: the run it was accepted
   * from), instead of with the run before. Each change on the way there is left out.
   */
  sinceAccepted?: boolean
}
