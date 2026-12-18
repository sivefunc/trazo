// What keeps an app busy that its code can see: requests in flight and short timers. Animations run
// by the native side (Reanimated, `useNativeDriver`) are not seen here; the tree read a frame apart
// catches the ones that move a layout, and the device's screenshot is still Trazo's last word.

/**
 * An upload (a body that is not text: a file, form data, bytes) is not work about to change the screen: the screen
 * shows it going, as a person sees it, and Maestro, which knows nothing of requests, captured it going. Text bodies
 * (JSON, a query string) count as before.
 */
export function isUpload(body: unknown): boolean {
  if (body === undefined || body === null || typeof body === 'string') return false
  return !(typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams)
}

/** Timers up to this long count as work about to happen (a debounce, a transition's end). */
export const SHORT_TIMER_MS = 1000

type Fn = (...args: unknown[]) => unknown
interface Globals {
  fetch?: unknown
  setTimeout: (fn: Fn, ms?: number, ...args: unknown[]) => unknown
  clearTimeout: (id: unknown) => void
  XMLHttpRequest?: { prototype: { send: Fn; addEventListener?: Fn } }
}

export interface Counters {
  requests(): number
  timers(): number
  /** The longest delay among the short timers pending, in ms; 0 when none. */
  longestTimer(): number
  /** The `fetch` and `setTimeout` from before the counting, for the helper's own use. */
  fetch:
    | ((
        url: string,
        init?: Record<string, unknown>,
      ) => Promise<{ status: number; json(): Promise<unknown>; text(): Promise<string> }>)
    | undefined
  setTimeout: (fn: () => void, ms: number) => unknown
}

/**
 * Starts counting on `g` (the app's global object). `fetch` is counted also when the app sets its own
 * later (Expo puts its native `fetch` in place after the app's first module runs): the property keeps
 * wrapping what is assigned to it.
 */
export function count(g: Globals): Counters {
  let requests = 0
  // While the helper itself calls out: the `fetch` it kept may send through `XMLHttpRequest`, which
  // counts the app's requests, and its own must not keep the app busy.
  let quiet = false
  const pending = new Map<unknown, number>()
  const ownFetch = typeof g.fetch === 'function' ? (g.fetch as Fn).bind(g) : undefined
  const ownTimeout = g.setTimeout.bind(g)
  const ownClear = g.clearTimeout.bind(g)

  const wrap = (f: unknown): unknown =>
    typeof f !== 'function'
      ? f
      : function counted(this: unknown, ...args: unknown[]) {
          const init = args[1]
          if (
            isUpload(
              typeof init === 'object' && init !== null
                ? (init as { body?: unknown }).body
                : undefined,
            )
          )
            return (f as Fn).apply(this, args)
          requests++
          let out: unknown
          try {
            out = (f as Fn).apply(this, args)
          } catch (e) {
            requests--
            throw e
          }
          const done = () => {
            requests--
          }
          if (out instanceof Promise) out.then(done, done)
          else done()
          return out
        }
  let current = wrap(g.fetch)
  Object.defineProperty(g, 'fetch', {
    configurable: true,
    enumerable: true,
    get: () => current,
    set: (f: unknown) => {
      current = wrap(f)
    },
  })

  const proto = g.XMLHttpRequest?.prototype
  if (proto && typeof proto.send === 'function' && typeof proto.addEventListener === 'function') {
    const send = proto.send
    proto.send = function counted(this: { addEventListener: Fn }, ...args: unknown[]) {
      if (quiet || isUpload(args[0])) return send.apply(this, args)
      requests++
      let open = true
      this.addEventListener('loadend', () => {
        if (open) requests--
        open = false
      })
      try {
        return send.apply(this, args)
      } catch (e) {
        if (open) requests--
        open = false
        throw e
      }
    }
  }

  g.setTimeout = (fn: Fn, ms?: number, ...args: unknown[]) => {
    const short = (ms ?? 0) <= SHORT_TIMER_MS
    let id: unknown
    id = ownTimeout(
      (...a: unknown[]) => {
        pending.delete(id)
        return fn(...a)
      },
      ms,
      ...args,
    )
    if (short) pending.set(id, ms ?? 0)
    return id
  }
  g.clearTimeout = (id: unknown) => {
    pending.delete(id)
    ownClear(id)
  }

  return {
    requests: () => requests,
    timers: () => pending.size,
    longestTimer: () => Math.max(0, ...pending.values()),
    fetch:
      ownFetch === undefined
        ? undefined
        : (((url: string, init?: Record<string, unknown>) => {
            quiet = true
            try {
              return ownFetch(url, init)
            } finally {
              quiet = false
            }
          }) as Counters['fetch']),
    setTimeout: (fn, ms) => ownTimeout(fn as Fn, ms),
  }
}

/** Longest a keyboard slide may take; a `will` event with no `did` after it stops counting then. */
export const KEYBOARD_SLIDE_MS = 1000

/**
 * Whether the keyboard is sliding: between React Native's `keyboardWillShow`/`keyboardWillHide` and the matching
 * `did` event (iOS sends both; Android only the `did` ones, so there it never counts as sliding).
 */
export function slideOf(
  keyboard: { addListener(event: string, listener: () => void): unknown },
  now: () => number,
): { moving(): boolean } {
  let since: number | undefined
  const start = () => {
    since = now()
  }
  const end = () => {
    since = undefined
  }
  keyboard.addListener('keyboardWillShow', start)
  keyboard.addListener('keyboardWillHide', start)
  keyboard.addListener('keyboardDidShow', end)
  keyboard.addListener('keyboardDidHide', end)
  return { moving: () => since !== undefined && now() - since < KEYBOARD_SLIDE_MS }
}
