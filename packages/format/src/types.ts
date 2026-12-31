export type Platform = 'ios' | 'android' | 'web'

/**
 * A bare string is visible text: the whole text, ignoring case, taken literally.
 * `{ id, text }` tries the id first and falls back to the text (spec 6.2, Android tag gaps).
 */
/** `{ contains }`: a piece of a text, for one that says more than the flow knows (a chat bubble with its time). */
export type Selector =
  string | { id: string; text?: string } | { text: string } | { contains: string }

export type Action =
  | { tap: Selector }
  | { click: Selector } // same action; `click` reads better on sites
  | { type: { into: Selector; text: string } } // replaces the field's content
  | { scroll: { to: Selector } | 'down' | 'up' }
  // Held long enough for any long-press handler (Maestro holds 3 s, the web 1 s); `{ on, hold }`
  // holds `on` for `hold` ms, for a handler that measures how long it was held (a recorder).
  | { longPress: LongPress }
  // A bare direction swipes the screen; `{ on, direction }` starts on that element's center and
  // ends at 90 % (right, down) or 10 % (left, up) of the screen, as Maestro does.
  | { swipe: Direction | { on: Selector; direction: Direction } }
  | { back: true }
  | 'back'
  // `file` is relative to the config file. `picker`: the system picker `into` opens on a phone,
  // the photo picker (default) or the Files picker; the web has one file chooser and ignores it.
  | { upload: { into: Selector; file: string; picker?: 'photos' | 'files' } }
  // Web only. Drags a file from the computer's disk onto `on` and drops it there, as a person drags
  // one from the desktop; `file` as `upload` takes it. A phone has no disk to drag from.
  | { drop: { on: Selector; file: string } }
  // Ends the app's process and starts it again, its data kept (a cold start: signed in when the app
  // kept its session). On the web the page closes and a new one opens at the start, same context.
  | { restart: true }
  // Opens a link of the app with the app closed (a cold start from the link): on a phone its process
  // ends, then the link opens it through the target's `scheme`; on the web a new page opens at the
  // path, same context. `path` as `open:`, which opens a link with the app running.
  | { link: { path: string; app: 'closed' } }
  // `for` waits for a selector (timeout in ms, default 15000); `ms` is a plain pause, for a product
  // that waits on a clock (a cache that only refetches after so many seconds): prefer `for`.
  | { wait: { for: Selector; timeout?: number } | { ms: number } }
  // Phones only. Delivers a notification to the app: `payload` is the push body (iOS: the APNs
  // JSON, handed to `xcrun simctl push` as it is; Android: what the target's `notificationLink`
  // takes), and `app` is the state the app is in when it arrives: in the background, or its
  // process killed. On iOS a `tapNotification` must follow it in the same `do:`.
  | { notify: { payload: string; app: 'background' | 'closed' } }
  // Phones only. Taps the notification just delivered: on Android the one in the notification
  // shade whose text contains this; on iOS the banner's place on the screen (the banner is not in
  // the tree Maestro reads), so there the text only names it in an error.
  | { tapNotification: string }

export type Direction = 'left' | 'right' | 'up' | 'down'

export type LongPress = Selector | { on: Selector; hold: number }

export type ActionKind =
  | 'tap'
  | 'click'
  | 'longPress'
  | 'type'
  | 'scroll'
  | 'swipe'
  | 'back'
  | 'upload'
  | 'drop'
  | 'restart'
  | 'link'
  | 'wait'
  | 'open'
  | 'notify'
  | 'tapNotification'

/** What a capture shows (spec 6.5): `ok` unless a target's `statuses:` matcher says otherwise. */
export type CaptureStatus = 'ok' | 'empty-state' | 'loading' | 'error' | 'auth-wall' | 'not-found'

/** The statuses a target's `statuses:` can match; `ok` is the default and `not-found` the guard's. */
export type MatchedStatus = 'loading' | 'error' | 'auth-wall' | 'empty-state'

export type Expect =
  | { visible: Selector; timeout?: number }
  | { notVisible: Selector; timeout?: number }
  | { text: { of: Selector; equals: string }; timeout?: number }
  | { status: CaptureStatus; timeout?: number } // checked by the runner on the capture, never by a provider

/** The expectations a provider checks: all but `status`, which the runner checks. */
export type ScreenExpect = Exclude<Expect, { status: CaptureStatus }>

/** `json`: a dot path in a backend answer, for example "id" or "items.0.id". */
export type SaveSource = { textOf: Selector } | { json: string }

export type MaskItem = Selector | { rect: [number, number, number, number] }

export interface Step {
  on: string // a target name from the config
  screen?: string // the screen this step ends on
  only?: Platform[]
  open?: string // app: a route path; site: a URL path
  do?: Action[]
  // `timeout`: ms the call may take before the step fails (default 60000). `wait`: ms to keep asking
  // while the answer is an error (4xx or 5xx), every half second, for what the backend does a moment
  // after the step before (a queued job); the step fails with the last answer. GET only (a POST would run twice).
  call?: {
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
    path: string
    body?: unknown
    timeout?: number
    wait?: number
  }
  run?: string // backend only: a shell command, run from the config's folder
  // One plain sentence on what the step does, for a person reading the viewer: a backend step has no screen to
  // show it, so its marker says this (and the request it made).
  note?: string
  expect?: Expect[]
  save?: Record<string, SaveSource>
  landmarks?: Selector[] // must be on the screen after the step (spec 6.4, arrival check)
  mask?: MaskItem[] // stored; used by the diffs
  replaces?: string[] // stored; used by the diffs
  use?: string // run another flow inline; a `use:` step has no other key but `only:` and `shortcuts:`
  shortcuts?: 'never' // on a `use:` step: it runs its flow in full whatever the speed profile (speed 3.2)
  localStorage?: Record<string, string> // web only: written to the page's storage before `open`
  route?: string // app: the route this screen is, such as `/requests/[id]` (phones record no URL)
  /**
   * `false`: nothing of the screen is read or kept after this step, not even on a failure (spec
   * 6.4), for a system screen that shows a person's data (a contacts or location picker): the
   * step opens and closes it. Captured when left out.
   */
  capture?: false
  at: { file: string; line: number; col: number } // filled by the parser
}

/**
 * A permission a flow's app can be given at its start (`permissions:` on a flow). The names are
 * those Maestro maps on both phones; the web maps the ones a browser has (spec 6.4).
 */
export type PermissionName =
  'camera' | 'contacts' | 'location' | 'microphone' | 'photos' | 'calendar' | 'notifications'
/** `unset`: as on a new phone, the app has never asked, so the system asks when it does. */
export type PermissionValue = 'allow' | 'deny' | 'unset'
/** What a flow's app gets when it starts. Every name not listed stays `allow` on phones. */
export type FlowPermissions = Partial<Record<PermissionName, PermissionValue>>

export interface Flow {
  name: string
  title: string
  description?: string
  category: string // the folder under the flows folder; "" at the top
  from?: { flow: string; screen: string }
  environments?: string[] // the environments it may run on besides the default
  /** This flow stands in for `use: <shortcut>` when the run's speed profile says so (speed spec 3.2). */
  shortcut?: string
  /** Values it reads that the flow pulling it in (`use:`, `from:`) saves; it never runs alone. */
  needs?: string[]
  /**
   * What the app gets at this flow's start (spec 6.4). Only the flow given to `trazo run` sets them:
   * a flow pulled in by `from:` or `use:` runs with the permissions of the flow that pulls it in.
   */
  permissions?: FlowPermissions
  /**
   * The phone's system text size for this flow, as a multiple of the default (1): iOS gets the
   * nearest content size category, Android `font_scale` as it is (spec 6.4). Only the flow given to
   * `trazo run` sets it, as `permissions`; the next flow has the device's own size again. Phones only.
   */
  fontScale?: number
  /**
   * `relaunch`: the flow after this one starts with a relaunch, also with `start: reset` (speed spec 3.7). For a
   * flow that changes what the system keeps for the app (a permission answered in a system dialog), which a reset
   * in place cannot undo. A flow that uses it (`use:`, `from:`) inherits it.
   */
  after?: 'relaunch'
  steps: Step[]
  file: string
  hash: string // sha256 of the file's bytes
}

export interface TargetConfig {
  name: string
  kind: 'app' | 'site' | 'backend'
  // app: ios bundle id, android package, deep-link scheme, web build URL
  ios?: string
  android?: string
  scheme?: string
  web?: string
  url?: string // site and backend: base URL
  viewport?: { width: number; height: number } // web only; app default 390x844, site default 1440x900
  build?: { ios?: string; android?: string } // app only: the .app and .apk installed when a session starts
  resetKeychain?: boolean // app only: wipe the iOS simulator's whole keychain before each flow
  screens?: { expoRouter: string } // app only: where its routes are listed (an Expo Router `app/` folder)
  /** Per status, elements that mark a capture as it, checked in this order; none means `ok`. */
  statuses?: Partial<Record<MatchedStatus, Selector[]>>
  /** Open each route with a parameter once per run with an id that cannot exist (spec 6.4). */
  deepLinkGuard?: boolean
  /**
   * Web only: ms a page may take to open (the session's first page and each `open:`); default 15000. A
   * deployed site reached over a slow link needs more; an environment can raise it for its own runs.
   */
  openTimeout?: number
  /**
   * App only, for `notify` on Android: a link of a test build of the app that posts the
   * notification itself, such as `/test/notify?payload={payload}`. `{payload}` is replaced with
   * the payload in base64url; the link opens through the target's `scheme`.
   */
  notificationLink?: string
  /**
   * App only, for `start: reset` (speed spec 3.7): a link of a test build of the app, such as
   * `/test/reset`, that shows an element with the id `trazo-reset`, then wipes what the app keeps and
   * reloads it, landing where a fresh start lands. Opened through the target's `scheme`.
   */
  resetLink?: string
}

/** A value an environment gives to every flow: text, or read from an environment variable (a secret). */
export type ValueSource = string | { fromEnv: string }

/**
 * Text `trazo publish` hides on a target's screens (spec 6.9): every match of `text`, a regular
 * expression, in an element's text is painted over in the published screenshots and replaced with
 * `█` in the published model. `screens` left out: every screen of the target.
 */
export interface RedactRule {
  target: string
  screens?: string[]
  text: string
}

/** One environment of the config (spec 6.1): what it changes for a run. */
export interface EnvironmentConfig {
  name: string
  default: boolean
  protected: boolean // production-like: never the default; a flow must list it, and `--env` must name it
  /** Every flow may run here without listing it (a branch's own environment); never on a protected one. */
  allFlows: boolean
  servers?: string[] // names from the top `servers:`; undefined = all of them
  network?: { allow: string[] } // replaces the top `network:` for this environment's runs
  redact?: RedactRule[] // replaces the top `redact:` for this environment's exports
  publishSince?: string // replaces the top `publishSince:` for this environment's exports
  publishUrl?: string // replaces the top `publishUrl:` for this environment's exports
  values: Record<string, ValueSource>
  targets: Record<string, Partial<Omit<TargetConfig, 'name' | 'kind'>>> // overrides of existing targets
}

/**
 * The answer that means a server is up. A plain URL: any answer below 500. With `status`, the
 * status must equal it; with `contains`, the body must contain that text.
 */
export interface ReadyCheck {
  url: string
  status?: number
  contains?: string
}

export interface ServerConfig {
  name: string
  command: string
  ready: string | ReadyCheck
  timeout?: number
  platforms?: Platform[] // only runs on these platforms need it; default all
}

/** A speed profile (speed spec 3.1): what a run does to go faster. `full` changes nothing. */
export interface SpeedProfile {
  name: string
  shortcuts: 'once' | 'always' | 'never' // when a `use:` takes its flow's shortcut (3.2)
  animations: 'on' | 'off' // off: the device prep turns animations down (3.3)
  settle: 'normal' | 'quick' // quick: shorter waits after a tap (3.4)
  start: 'relaunch' | 'reset' // reset: between flows that start alike, the app's `resetLink` (3.7)
  drive: 'maestro' | 'agent' // phones: agent = the helper inside the app's test build taps and reads (3.8)
  stillShots: 'changed' | 'always' // agent: two equal screenshots only after a push, a modal or the keyboard (3.8)
  captureSave: 'background' | 'inline' // background: a step goes on while its screenshot is written as WebP (3.10)
}

/** The viewer's views, as its address names them after `#`. */
export type View = 'overview' | 'map' | 'review' | 'screen' | 'flows' | 'runs' | 'agent'

export interface Config {
  file: string
  dir: string
  flows: string // folder, default "flows"
  store: string // folder, default ".trazo"
  targets: Record<string, TargetConfig>
  providers: Record<Platform, string> // default ios/android "maestro", web "playwright"
  repos: Record<string, string> // name -> folder (relative to the config); commits recorded per run
  servers?: ServerConfig[] // started if `ready` does not answer
  environments?: Record<string, EnvironmentConfig>
  devices?: { physical: 'allow' | 'refuse' } // `refuse`: Android runs on an emulator only
  /** Web runs only: every request to a host not on `allow` is aborted. Hosts in lower case, no port. */
  network?: { allow: string[] }
  /** What `trazo publish` hides in the screenshots and the model; left out, nothing. */
  redact?: RedactRule[]
  /**
   * The first run `trazo publish` writes: a run id, or an ISO date-time (runs started at or after
   * it). Older runs are left out of the export. Left out, every run.
   */
  publishSince?: string
  /**
   * Where the export will be served, such as `https://example.org/trazo/`. With it, `trazo publish`
   * writes a picture of the map and the link preview tags that point at it (an absolute address).
   */
  publishUrl?: string
  /** The viewer's first view when its address names none; default `overview`. `map` is the whole map. */
  startView?: View
  /** The config's `speed:`: its profiles (never `full`, which is built in) and the default. */
  speed?: { default: string; profiles: Record<string, SpeedProfile> }
}

export interface Diagnostic {
  file: string
  line: number
  col: number
  severity: 'error' | 'warning'
  code: string
  message: string
}

/** index: 1-based within the resolved list. flow: the flow whose file holds the step. */
export interface ResolvedStep extends Step {
  flow: string
  index: number
}

/** The structural subset of provider-api's ProviderInfo that `validate` needs. */
export interface ProviderCaps {
  actions: string[]
  selectors: ('text' | 'id' | 'contains')[]
}
