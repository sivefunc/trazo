// What Trazo and the helper inside an app's test build say to each other (speed spec 4). The app asks
// Trazo for the next command over HTTP (`GET /agent/next`, held until there is one) and posts each
// result (`POST /agent/result`): the app reaches the computer, never the other way round, so a phone
// needs no open port, and an Android emulator reaches it through `adb reverse`.

/** An element on the screen, as the app's own code sees it: in the app's layout units (dp, points). */
export interface AgentNode {
  role: string // the native view's name (`RCTView`, `RCTText`…), or its accessibility role
  id?: string // `testID`
  text?: string // the text it shows; a field's value; else its accessibility label
  key?: string // screens and modals: their React key (a route's key), to tell them apart
  input?: true // a text field (a native text input), whatever its accessibility role says
  image?: string // an image (a native image view), whatever its role: what it shows (its source), '' when unknown
  bounds: [x: number, y: number, w: number, h: number]
  children: AgentNode[]
}

/** A selector as in a flow: text alone, an id, an id that falls back to text, or a piece of a text. */
export type AgentSelector =
  string | { id: string; text?: string } | { text: string } | { contains: string }

export type AgentCommand =
  | { cmd: 'ping' }
  /** What the helper sees: React's renderers and roots, the measuring module. */
  | { cmd: 'about' }
  /**
   * The screen's tree; with `idleMs`, once the app is idle (or that long has passed). Answers `{ tree, busy?,
   * waited?, stillMs?, keyboard? }`; `stillMs`, with `idleMs`: how long the tree has been the same, counted from the
   * start of a read when it changed since the last one (the helper did not see when).
   */
  | { cmd: 'tree'; idleMs?: number }
  /** Waits until the app is idle, up to `ms`. */
  | { cmd: 'idle'; ms: number }
  /** Presses the element, once it is on top at its center; waits up to `ms` for it to show. */
  | { cmd: 'tap'; selector: AgentSelector; ms: number }
  /** Replaces a field's text, as a person typing would leave it. */
  | { cmd: 'type'; selector: AgentSelector; text: string; ms: number }

export interface AgentHello {
  boot: string // a new id each time the app's code starts (a launch, a reload)
  platform: string
  window: { width: number; height: number; scale: number }
}

/** What the app answers. `native`: the helper cannot do it (no press handler, a system view): use the device. */
export type AgentResult =
  | { id: number; ok: true; value?: unknown }
  | { id: number; ok: false; error: string; native?: boolean; unreached?: boolean }

/** Why the app is not idle, when it is not. */
export interface Busy {
  requests: number // requests in flight
  timers: number // short timers pending (under a second)
  moving: boolean // two tree reads a frame apart differ
  keyboard?: boolean // the keyboard is sliding in or out
  sheet?: boolean // iOS is bringing a modal in or taking it out
}

/** What a read waited on before the app was idle: how many frames each reason held, and the longest short timer. */
export interface Waited {
  frames: number // frames looked at
  requests: number // frames with a request in flight
  timers: number // frames with a short timer pending
  moving: number // frames where the tree differed from the frame before
  timerMs: number // the longest delay among the short timers seen pending
  keyboard?: number // frames with the keyboard sliding
  sheet?: number // frames with a modal coming in or going out
}
