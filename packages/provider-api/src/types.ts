import type {
  FlowPermissions,
  Platform,
  ResolvedStep,
  Selector,
  SpeedProfile,
  TargetConfig,
} from '@trazo/format'

export interface ProviderInfo {
  name: string // "maestro", "playwright"
  version: string // of the underlying tool
  platforms: Platform[]
  actions: string[] // action kinds it can run: tap, click, longPress, type, scroll, swipe, back, upload, drop, restart, link, wait, open, notify, tapNotification
  selectors: ('text' | 'id' | 'contains')[]
}

export interface StartOptions {
  device?: string // simulator udid or emulator serial; required on ios and android
  runDir: string // where the session may write files (logs)
  /**
   * A folder kept across runs (the store): a phone provider keeps there what it must put back on a
   * device when a run cannot (speed spec 3.3). Left out: nothing is kept.
   */
  stateDir?: string
  log: (line: string) => void
  configDir: string // upload paths are relative to it
  physical?: 'allow' | 'refuse' // the config's `devices: { physical }`; `refuse`: an Android emulator only
  /** The config's `network`: a web session aborts every request to a host not on `allow`. */
  network?: { allow: string[] }
  /**
   * The run's speed profile, what providers act on (speed spec 3.3, 3.4): `animations: off` turns
   * the device's animations down in its prep, `settle: quick` shortens a tap's wait. Left out: on,
   * normal.
   */
  speed?: Pick<SpeedProfile, 'animations' | 'settle'> &
    Partial<Pick<SpeedProfile, 'drive' | 'stillShots'>>
}

export interface Provider {
  info(): Promise<ProviderInfo>
  start(target: TargetConfig, platform: Platform, opts: StartOptions): Promise<Session>
  /**
   * What this computer lacks to run on a platform: one sentence each, with how to get it. Empty
   * when nothing is missing.
   */
  missing(platform: Platform): Promise<string[]>
}

export interface StepResult {
  ok: boolean
  error?: string // one sentence
  ms: number
  url?: string // route or URL after the step, when the provider knows it
  log?: string[] // the last log lines
  /**
   * What the step did without being able to check it (a notification's banner tapped by its place):
   * the runner adds it to any failure of the step, its own checks after the step too.
   */
  caveat?: string
}

export interface ReplayFile {
  file: string // a file name, written to the run folder
  content: string
}

export interface Session {
  profile: string // for example "ios-iphone-17-pro", "android-pixel-7", "web-390", "site-1440"
  /**
   * Start of each flow: the app fresh (state cleared); a site: a new context, logged out. An app's
   * `permissions` are the running flow's (spec 6.4), for this start only: left out, a phone app
   * gets every permission and a browser none, as before. A phone app's `fontScale` is the running
   * flow's system text size (spec 6.4), set before the app starts; left out, the device's own.
   * `reset` (speed spec 3.7): the flow before on this session passed and both start alike, so a
   * phone app may be wiped in place by its target's `resetLink` instead; a provider without one
   * relaunches.
   */
  relaunch(start?: {
    permissions?: FlowPermissions
    fontScale?: number
    reset?: boolean
  }): Promise<void>
  /** Runs `open`, `do` and `expect` of one step, with `${name}` already substituted or in `values`. */
  step(step: ResolvedStep, values: Record<string, string>): Promise<StepResult>
  screenshot(): Promise<Uint8Array> // PNG
  tree(): Promise<ElementNode>
  /**
   * True while `tree()` answers only once the screen is still (the app's own helper waits for it): the runner
   * then takes the first read as settled instead of reading again to compare (speed spec 3.8).
   */
  readonly stillTree?: boolean
  /**
   * The screen as the device shows it, when `tree()` comes from inside the app (speed spec 3.8): a system
   * question over the app is not in the app's tree. The runner asks it once before failing a step's landmarks.
   */
  deviceTree?(): Promise<ElementNode>
  /**
   * True once the step's last action, waits left out, was a scroll that moved something (web). A long page reads
   * the same scrolled or not, so its tree does not tell; the runner asks before it says the screen did not change.
   */
  scrolled?(): Promise<boolean>
  /** For `save:`; '' when the element has no text. Throws when the element is not found. */
  read(selector: Selector): Promise<string>
  /** One list per flow, in run order; each flow starts with a fresh app or a new site context. */
  replay(flows: ResolvedStep[][]): ReplayFile | undefined
  /**
   * The page's address now (web), read by the runner after the still-screen wait: the step's
   * `url` can predate a navigation its last tap started. Phones have none.
   */
  url?(): string
  /** With `network.allow` (web): the requests aborted so far, by host. Phones have none. */
  blocked?(): Record<string, number>
  stop(): Promise<void>
}

export interface ElementNode {
  role: string
  text?: string
  id?: string
  bounds?: [x: number, y: number, w: number, h: number]
  children: ElementNode[]
}
