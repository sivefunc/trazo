// What the helper does for each command (protocol.ts). Everything it needs from the app's runtime comes
// in `Env`, so the same code runs in tests with fake fibers and a fake clock.

import {
  build,
  describe,
  digest,
  disabled,
  type Fiber,
  findItems,
  isInput,
  isModal,
  hitTest,
  inputPropsOf,
  type Item,
  pressHandlerOf,
  type Rect,
  type Sheet,
  unclippedAt,
  within,
} from './fiber.ts'
import type { AgentCommand, AgentNode, AgentSelector, Busy, Waited } from './protocol.ts'

export interface Env {
  roots(): Fiber[]
  window(): { width: number; height: number }
  measure(stateNode: unknown): Rect | undefined
  focus(stateNode: unknown): void
  /** The keyboard's box while it is up: a finger there presses a key, not the app. */
  keyboard(): Rect | undefined
  /** Closes the keyboard, as a tap outside the field does in a scroll view (React Native's `Keyboard.dismiss`). */
  dismissKeyboard?(): void
  /** The keyboard is sliding in or out (between its `will` and `did` events): the native side still moves. */
  keyboardMoving?(): boolean
  /**
   * iOS only: when a modal last finished coming in (`onShow`), undefined when none has. Being there is what makes
   * the helper wait for modals: Android takes a press, and a close, while its dialog still slides.
   */
  sheetShownAt?(): number | undefined
  requests(): number
  timers(): number
  /** The longest delay among the short timers pending; for `waited`. */
  longestTimer?(): number
  frame(): Promise<void>
  now(): number
  sleep(ms: number): Promise<void>
  /** For `about`. */
  about?(): Record<string, unknown>
  /** How many native alerts (`Alert.alert`, `Alert.prompt`) are up: they are not in React's tree. */
  alerts?(): number
  /**
   * Whether the app is not the one in front (React Native's `AppState` is not `active`): a system dialog (a
   * permission question) or another app is over it, and neither is in React's tree.
   */
  away?(): boolean
}

/** A command the helper cannot do; `native`: the device can (a gesture handler, a system view). */
export class AgentError extends Error {
  native: boolean
  /** It failed before it pressed or typed anything (not found, covered, not ready): the app is as it was. */
  unreached: boolean
  constructor(message: string, native = false, unreached = false) {
    super(message)
    this.native = native
    this.unreached = unreached
  }
}

/** A native alert or a system dialog is over the app: what React's tree shows is under it, and only the device can reach it. */
function noAlert(env: Env): void {
  if ((env.alerts?.() ?? 0) > 0)
    throw new AgentError("A native alert is over the app; it is not in React's tree.", true)
  if (env.away?.())
    throw new AgentError(
      "The app is not in front (a system dialog, a permission question): it is not in React's tree.",
      true,
    )
}

/** Between two looks while waiting for an element. */
export const LOOK_MS = 50

/** The whole screen: every React root's tree, later roots drawn over earlier ones. */
export function screen(env: Env): Item {
  const window = env.window()
  const roots = env.roots().map((r) => build(r, window, env.measure))
  watchSheets(
    env,
    roots.flatMap((r) => r.sheets ?? []),
  )
  const top =
    roots[0] ??
    build(
      {
        tag: 3,
        type: null,
        memoizedProps: null,
        stateNode: null,
        child: null,
        sibling: null,
        return: null,
      },
      window,
      env.measure,
    )
  for (const other of roots.slice(1)) {
    for (const k of other.kids) {
      k.parent = top
      top.kids.push(k)
      top.node.children.push(k.node)
    }
  }
  return top
}

/** Longest a modal may take to come in, or to go while React keeps it mounted until iOS has dismissed it. */
export const SHEET_SLIDE_MS = 1000
/** How long a modal that React unmounted at once is taken to be going out: nothing says when it is gone (iOS: 0.5 s). */
export const SHEET_GONE_MS = 700

/** Per app: the animated modals of the last read, and the one coming in or going out. */
interface Sheets {
  at: number // when the last read was
  mounted: Map<unknown, boolean> // by native view: whether it was closing
  /** `after`: an `onShow` later than this is its own. */
  opening?: { after: number; until: number } | undefined
  closing?: { until: number } | undefined
}
const sheetsOf = new WeakMap<Env, Sheets>()

/**
 * Sees modals come and go between two reads. A press that closes one while iOS still brings it in is lost to UIKit:
 * an empty window stays over the app and takes every touch, and React's tree no longer has the modal. A finger
 * cannot do it: iOS takes no touches meanwhile.
 */
function watchSheets(env: Env, found: Sheet[]): void {
  if (!env.sheetShownAt) return
  const now = env.now()
  const s: Sheets = sheetsOf.get(env) ?? { at: Number.NEGATIVE_INFINITY, mounted: new Map() }
  sheetsOf.set(env, s)
  const mounted = new Map(found.map((f) => [f.host, f.closing]))
  for (const [host, closing] of mounted) {
    const before = s.mounted.get(host)
    if (!closing && before !== false) s.opening = { after: s.at, until: now + SHEET_SLIDE_MS }
    if (closing && before === false) {
      s.opening = undefined
      s.closing = { until: now + SHEET_SLIDE_MS }
    }
  }
  for (const [host, closing] of s.mounted) {
    if (mounted.has(host)) continue
    // React Native unmounts one that was closing when iOS says it is gone.
    s.closing = closing ? undefined : { until: now + SHEET_GONE_MS }
    if (!closing) s.opening = undefined
  }
  s.mounted = mounted
  s.at = now
}

/** Whether iOS is still bringing a modal in or taking it out, as of the last read. */
function sheetMoving(env: Env): boolean {
  const s = sheetsOf.get(env)
  if (!s) return false
  const now = env.now()
  if (s.closing && now < s.closing.until) return true
  const shown = env.sheetShownAt?.()
  return (
    s.opening !== undefined &&
    now < s.opening.until &&
    (shown === undefined || shown <= s.opening.after)
  )
}

/** Undefined once the app is idle; else, after `ms`, what kept it busy. Two looks a frame apart at least. */
export async function idle(env: Env, ms: number): Promise<Busy | undefined> {
  return (await settled(env, ms)).busy
}

/** Per app: the screen the last read ended on, and since when it has been the same (`stillMs`). */
const lastSeen = new WeakMap<Env, { digest: string; since: number }>()

/** `idle`, with the screen it last read: the answer to a read, built once (a build walks every view). */
async function settled(
  env: Env,
  ms: number,
  quietFrames = 1,
): Promise<{ busy?: Busy; node: AgentNode; waited: Waited; stillMs: number }> {
  const start = env.now()
  const until = start + ms
  const waited: Waited = { frames: 0, requests: 0, timers: 0, moving: 0, timerMs: 0 }
  let node = screen(env).node
  let before = digest(node)
  // A screen other than the one the last read ended on changed in between, at a time not seen: count from now.
  const seen = lastSeen.get(env)
  let since = seen && seen.digest === before ? seen.since : start
  const done = (busy?: Busy) => {
    lastSeen.set(env, { digest: before, since })
    return { ...(busy ? { busy } : {}), node, waited, stillMs: env.now() - since }
  }
  let quiet = 0
  for (;;) {
    // A system dialog or another app is over it: nothing of the app moves for the device to wait for, and on
    // Android a paused app gets no frame to wait on.
    if (env.away?.()) return done()
    await env.frame()
    node = screen(env).node
    const now = digest(node)
    const keyboard = env.keyboardMoving?.() === true
    const sheet = sheetMoving(env)
    const busy: Busy = {
      requests: env.requests(),
      timers: env.timers(),
      moving: now !== before,
      ...(keyboard ? { keyboard } : {}),
      ...(sheet ? { sheet } : {}),
    }
    before = now
    waited.frames++
    if (busy.requests) waited.requests++
    if (busy.timers) {
      waited.timers++
      waited.timerMs = Math.max(waited.timerMs, env.longestTimer?.() ?? 0)
    }
    if (busy.moving) {
      waited.moving++
      since = env.now()
    }
    if (keyboard) waited.keyboard = (waited.keyboard ?? 0) + 1
    if (sheet) waited.sheet = (waited.sheet ?? 0) + 1
    quiet = !busy.requests && !busy.timers && !busy.moving && !keyboard && !sheet ? quiet + 1 : 0
    if (quiet >= quietFrames) return done()
    if (env.now() >= until) return done(busy)
  }
}

/**
 * After a tap or typing: how long the app may take to settle, and how many quiet frames in a row count as settled.
 * Maestro waits for a still screen after each of its commands; without this the next action (or Maestro's own, in
 * the same step) ran while the keyboard still slid or before the press's request had started.
 */
export const ACTION_SETTLE_MS = 3000
/** How long typing waits for the keyboard to start coming up after the field took the focus. */
export const KEYBOARD_WAIT_MS = 1000
export const ACTION_QUIET_FRAMES = 6

const name = (s: AgentSelector) =>
  typeof s === 'string'
    ? `"${s}"`
    : 'contains' in s
      ? `a text with "${s.contains}"`
      : 'id' in s
        ? `#${s.id}${s.text ? ` or "${s.text}"` : ''}`
        : `"${s.text}"`

/** Looks until the selector names an item on the screen that `ready` accepts; `ready` says why not. */
async function look(
  env: Env,
  selector: AgentSelector,
  ms: number,
  ready: (item: Item, root: Item) => string | undefined,
): Promise<{ item: Item; root: Item }> {
  const until = env.now() + ms
  let why: string | undefined
  for (;;) {
    // An alert or a system dialog may have come up while it waited: the device then acts.
    noAlert(env)
    const root = screen(env)
    // Each match in turn: one on a screen still mounted under the top one is covered, the top one's is not.
    why = undefined
    if (sheetMoving(env))
      why = `${name(selector)} has to wait: a modal is still coming in or going out`
    else
      for (const item of findItems(root, selector, env.window())) {
        const not = ready(item, root)
        if (not === undefined) return { item, root }
        why ??= not
      }
    if (env.now() >= until)
      // Not in the app's tree at all: a native view (a header, an alert, a system dialog) the device can reach.
      throw why === undefined
        ? new AgentError(`${name(selector)} is not on the screen.`, true, true)
        : new AgentError(`${why}.`, false, true)
    await env.sleep(LOOK_MS)
  }
}

const center = (item: Item) => {
  const [x, y, w, h] = item.node.bounds
  return { x: x + w / 2, y: y + h / 2 }
}

/**
 * A press event as React Native's responder hands one to `onPress`. With the fields a native button of
 * react-native-gesture-handler 3 gives, too: its `Pressable` drops, and says nothing, a press whose `x` and `y`
 * are not inside it.
 */
function pressEvent(x: number, y: number, item: Item, at: number) {
  const [bx, by] = item.node.bounds
  const nativeEvent = {
    pageX: x,
    pageY: y,
    locationX: x - bx,
    locationY: y - by,
    timestamp: at,
    identifier: 0,
    touches: [],
    changedTouches: [],
  }
  return {
    nativeEvent,
    x: x - bx,
    y: y - by,
    absoluteX: x,
    absoluteY: y,
    pointerInside: true,
    target: item.fiber.stateNode,
    currentTarget: item.fiber.stateNode,
    defaultPrevented: false,
    isDefaultPrevented: () => false,
    isPropagationStopped: () => false,
    preventDefault: () => {},
    stopPropagation: () => {},
    persist: () => {},
  }
}

/**
 * Presses what a finger at the element's center would: the element must be on top there (a covered
 * button fails, naming what covers it), and the press goes to the nearest `onPress` up from what the
 * finger lands on. No `onPress` (a gesture handler, a native control): `native`, for the device.
 */
export async function tap(env: Env, selector: AgentSelector, ms: number): Promise<void> {
  noAlert(env)
  let handler: Record<string, unknown> | undefined
  let at = { x: 0, y: 0 }
  let landed: Item | undefined
  await look(env, selector, ms, (item, root) => {
    at = center(item)
    const k = env.keyboard()
    if (k && at.x >= k.x && at.x < k.x + k.width && at.y >= k.y && at.y < k.y + k.height)
      return `${name(selector)} is under the keyboard`
    const hit = hitTest(root, at.x, at.y)
    // The finger lands on the element, on something in it, or on what holds it when the element itself takes no
    // touches (a label inside its button) and the press goes to the element's own button: anything else covers it.
    const own = (h: Item) =>
      within(h, item) ||
      (within(item, h) &&
        unclippedAt(item, at.x, at.y) &&
        pressHandlerOf(h) !== undefined &&
        pressHandlerOf(h) === pressHandlerOf(item))
    if (!hit || !own(hit))
      return `${name(selector)} is covered at its center by ${hit ? describe(hit) : 'nothing that takes touches'}`
    handler = pressHandlerOf(hit)
    landed = hit
    // With the keyboard up a finger may only close it (below): then a disabled button is no matter.
    if (env.keyboard() && !isInput(hit.fiber.type) && onlyClosesKeyboard(hit, handler))
      return undefined
    if (handler && disabled(handler)) return `${name(selector)} is disabled`
    return undefined
  })
  // With the keyboard up, a finger outside the text field, in a scroll view that keeps React Native's default
  // `keyboardShouldPersistTaps` ('never'), only closes the keyboard: the press does not reach what it lands on.
  if (
    landed &&
    env.keyboard() &&
    !isInput(landed.fiber.type) &&
    onlyClosesKeyboard(landed, handler)
  ) {
    lastSeen.delete(env)
    env.dismissKeyboard?.()
    return
  }
  if (!handler || !landed)
    throw new AgentError(`${name(selector)} has no press handler the app's code can reach.`, true)
  const e = pressEvent(at.x, at.y, landed, env.now())
  const call = (k: string) => {
    const f = handler?.[k]
    if (typeof f === 'function') f(e)
  }
  // What the press opens and closes before the next read is not seen: that read counts from its own start.
  lastSeen.delete(env)
  call('onPressIn')
  call('onPress')
  call('onPressOut')
}

/**
 * Whether a tap that lands on `item`, with the keyboard up, only closes it: the nearest scroll view around it keeps
 * `keyboardShouldPersistTaps` at `never` (the default), or at `handled` with nothing to press. None around it: no.
 */
function onlyClosesKeyboard(item: Item, handler: Record<string, unknown> | undefined): boolean {
  for (let i: Item | undefined = item; i; i = i.parent) {
    const t = i.fiber.type
    if (typeof t === 'string' && /ScrollView$/.test(t)) {
      const props = (typeof i.fiber.memoizedProps === 'object' && i.fiber.memoizedProps) as Record<
        string,
        unknown
      >
      // React Native: with its pan responder off, the scroll view lets every touch through to what it holds.
      if (props.disableScrollViewPanResponder === true) return false
      const keep = props.keyboardShouldPersistTaps
      if (keep === 'always' || keep === true) return false
      if (keep === 'handled') return handler === undefined
      return true
    }
    // A modal is a window of its own: a scroll view that holds it in React's tree does not get its touches.
    if (isModal(i)) return false
  }
  return false
}

/**
 * Leaves `text` in the field as a person typing it would: the field takes the focus (the keyboard
 * comes up) and its change handler hears the new text, through the native field's own `onChange`
 * when it has one, so React Native's text input keeps its value in step. The field must be on top at
 * its center, as for a tap, and takes no more than its `maxLength`, as the native field would.
 */
export async function type(
  env: Env,
  selector: AgentSelector,
  text: string,
  ms: number,
): Promise<void> {
  noAlert(env)
  // What it names is on the screen but holds no field of its own (boxes over a hidden field, say): the device
  // taps it and types into what that focuses, as a person would.
  const named = findItems(screen(env), selector, env.window())
  if (named.length > 0 && !named.some((i) => isInput(i.fiber.type)))
    throw new AgentError(
      `${name(selector)} is not a text field; the device types into what it focuses.`,
      true,
    )
  let props: Record<string, unknown> | undefined
  const { item } = await look(env, selector, ms, (item, root) => {
    props = inputPropsOf(item)
    if (!props) return `${name(selector)} is not a text field`
    if (props.editable === false || disabled(props)) return `${name(selector)} does not take text`
    const at = center(item)
    const hit = hitTest(root, at.x, at.y)
    if (!hit || !within(hit, item))
      return `${name(selector)} is covered at its center by ${hit ? describe(hit) : 'nothing that takes touches'}`
    return undefined
  })
  env.focus(item.fiber.stateNode)
  const host = (typeof item.fiber.memoizedProps === 'object' && item.fiber.memoizedProps) as Record<
    string,
    unknown
  >
  const max = host.maxLength ?? props?.maxLength
  const kept = typeof max === 'number' && max >= 0 ? text.slice(0, max) : text
  // The native field takes text from JS only when the count it sees is its own (iOS Fabric compares for
  // equality): the event carries the count the field last reported, not a new one.
  const count = host.mostRecentEventCount
  const eventCount = typeof count === 'number' ? count : 0
  const event = { nativeEvent: { text: kept, eventCount, target: 0 } }
  lastSeen.delete(env)
  if (typeof host.onChange === 'function') host.onChange(event)
  else if (typeof props?.onChangeText === 'function') props.onChangeText(kept)
  else if (typeof props?.onChange === 'function') props.onChange(event)
}

const count = (n: { children: unknown[] }): number =>
  1 + (n.children as { children: unknown[] }[]).reduce((s, c) => s + count(c), 0)

/** Runs one command; its value, or throws. */
export async function run(env: Env, c: AgentCommand): Promise<unknown> {
  switch (c.cmd) {
    case 'ping':
      return 'pong'
    case 'about':
      return { ...env.about?.(), window: env.window(), nodes: count(screen(env).node) }
    case 'tree': {
      noAlert(env)
      const { busy, node, waited, stillMs } =
        c.idleMs === undefined
          ? { busy: undefined, node: screen(env).node, waited: undefined, stillMs: undefined }
          : await settled(env, c.idleMs)
      // Again after the wait: an alert or a system dialog may have come up meanwhile.
      noAlert(env)
      const k = env.keyboard()
      return {
        tree: node,
        ...(busy ? { busy } : {}),
        ...(waited && waited.frames > 1 ? { waited } : {}),
        ...(stillMs === undefined ? {} : { stillMs }),
        ...(k ? { keyboard: [k.x, k.y, k.width, k.height] } : {}),
      }
    }
    case 'idle':
      return { busy: (await idle(env, c.ms)) ?? null }
    case 'tap':
    case 'type': {
      if (c.cmd === 'tap') await tap(env, c.selector, c.ms)
      else {
        await type(env, c.selector, c.text, c.ms)
        // A finger on the field brings the keyboard up before the text goes in; from code it comes a moment later,
        // and the next press then lands while it slides in. Wait for it, as typing by hand would.
        const until = env.now() + KEYBOARD_WAIT_MS
        // Not once the app left the front (a system screen over it): on Android a paused app gets no frame.
        while (!env.keyboard() && !env.keyboardMoving?.() && !env.away?.() && env.now() < until)
          await env.frame()
      }
      // As Maestro after each command: the app settles before the next action looks at it.
      const { busy, waited } = await settled(env, ACTION_SETTLE_MS, ACTION_QUIET_FRAMES)
      return { ...(busy ? { busy } : {}), waited }
    }
  }
}
