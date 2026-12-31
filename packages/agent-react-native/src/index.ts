// The helper inside a React Native app's test build (speed spec 4). The app's entry imports it before
// anything else and calls `startTrazoAgent` only in its test build:
//
//   import { startTrazoAgent } from '@trazo/agent-react-native'
//   if (isTestBuild) startTrazoAgent({ url: 'http://127.0.0.1:8735' })
//   import 'expo-router/entry'
//
// Starting it installs React's developer-tools hook (so it must run before React Native's renderer
// loads: in the entry, before the app's first import), counts the app's requests and timers, and
// opens the link to Trazo. It also counts the native alerts up (`Alert.alert`) and watches whether the app is in
// front (`AppState`): React's tree shows neither an alert nor a system dialog over the app. Only imported, it does
// nothing: a build that never starts it is as before.

import { AgentError, type Env, run } from './agent.ts'
import { type AlertModule, trackAlerts } from './alerts.ts'
import { currentRoots, heard, installHook, rootOf } from './hook.ts'
import type { Fiber } from './fiber.ts'
import { count, slideOf } from './idle.ts'
import { serve } from './link.ts'
import type { AgentCommand, AgentResult } from './protocol.ts'

export type { AgentCommand, AgentHello, AgentNode, AgentResult, Busy, Waited } from './protocol.ts'

declare const require: (name: string) => unknown

interface ReactNative {
  Alert: AlertModule
  AppState: {
    currentState: string | null
    addEventListener(event: 'change', listener: (state: string) => void): unknown
  }
  AppRegistry: { setWrapperComponentProvider(provider: () => unknown): void }
  Keyboard: {
    addListener(event: string, listener: () => void): unknown
    dismiss(): void
    isVisible(): boolean
    metrics(): { screenX: number; screenY: number; width: number; height: number } | undefined
  }
  Dimensions: { get(w: 'window'): { width: number; height: number; scale: number } }
  Platform: { OS: string }
  TurboModuleRegistry: { get(name: string): unknown }
}

interface NativeDOM {
  getBoundingClientRect(node: unknown, includeTransform: boolean): ReadonlyArray<number>
}

/** How long a wait for the next frame lasts when none comes (the app is paused). */
const FRAME_FALLBACK_MS = 100

/**
 * When a modal last finished coming in: React Native gives every native event to `RawEventEmitter` before React has
 * it, whether the app listens to `onShow` or not. The path is React Native's own and may go: then nothing is heard,
 * and the helper waits by time (`SHEET_SLIDE_MS`). In a `try`, Metro bundles without a file that is not there.
 */
function modalShown(now: () => number): () => number | undefined {
  let at: number | undefined
  try {
    // biome-ignore lint/suspicious/noReactNativeDeepImports: no public way to hear a modal that is in.
    const raw = require('react-native/Libraries/Core/RawEventEmitter') as {
      default?: { addListener(event: string, listener: () => void): unknown }
    }
    raw.default?.addListener('topShow', () => {
      at = now()
    })
  } catch {}
  return () => at
}

let started = false

/** Opens the link to Trazo at `url`. Call it once, in the test build only. */
export function startTrazoAgent(opts: { url: string }): void {
  if (started) return
  started = true
  installHook(globalThis as unknown as Record<string, unknown>)
  const g = globalThis as unknown as Parameters<typeof count>[0]
  const counters = count(g)
  const rn = require('react-native') as ReactNative
  const dom = rn.TurboModuleRegistry.get('NativeDOMCxx') as NativeDOM | null
  // Each root of the app inside a component of the helper's, which finds its root from its own fiber: React
  // tells the hook only if the hook was there before React Native's renderer loaded.
  const React = require('react') as {
    Component: new (props: { children?: unknown }) => { props: { children?: unknown } }
  }
  class TrazoRoot extends React.Component {
    componentDidMount(): void {
      rootOf((this as unknown as { _reactInternals?: Fiber })._reactInternals)
    }
    render(): unknown {
      return this.props.children ?? null
    }
  }
  rn.AppRegistry.setWrapperComponentProvider(() => TrazoRoot)
  const keyboardSlide = slideOf(rn.Keyboard, () => Date.now())
  const sheetShownAt = rn.Platform.OS === 'ios' ? modalShown(() => Date.now()) : undefined
  // Waits for a frame that end when the app leaves the front (see `frame`).
  const awake = new Set<() => void>()
  rn.AppState.addEventListener('change', (state) => {
    if (state !== 'active') for (const w of [...awake]) w()
  })
  // A native alert is not in React's tree: while one is up, the device reads and taps (`native`).
  const alerts = trackAlerts(rn.Alert)
  const sleep = (ms: number) => new Promise<void>((r) => counters.setTimeout(r, ms))
  const env: Env = {
    roots: currentRoots,
    window: () => {
      const w = rn.Dimensions.get('window')
      return { width: w.width, height: w.height }
    },
    measure: (stateNode) => {
      // Fabric: the host instance holds its shadow node; the DOM module measures it as laid out now.
      const node = (stateNode as { node?: unknown } | null)?.node
      if (!dom || node === undefined) return undefined
      const r = dom.getBoundingClientRect(node, true)
      return { x: r[0] ?? 0, y: r[1] ?? 0, width: r[2] ?? 0, height: r[3] ?? 0 }
    },
    focus: (stateNode) => {
      const pub = (stateNode as { canonical?: { publicInstance?: { focus?: () => void } } } | null)
        ?.canonical?.publicInstance
      pub?.focus?.()
    },
    dismissKeyboard: () => rn.Keyboard.dismiss(),
    keyboardMoving: () => keyboardSlide.moving(),
    ...(sheetShownAt ? { sheetShownAt } : {}),
    keyboard: () => {
      const m = rn.Keyboard.isVisible() ? rn.Keyboard.metrics() : undefined
      return m ? { x: m.screenX, y: m.screenY, width: m.width, height: m.height } : undefined
    },
    requests: counters.requests,
    timers: counters.timers,
    longestTimer: counters.longestTimer,
    // A paused app (a system dialog over it on Android) gets no frames and, on Android, no timers either (both run
    // on the frame clock): the app leaving the front ends the wait instead, through its AppState event.
    frame: () =>
      new Promise<void>((r) => {
        const wake = () => {
          clearTimeout(t as Parameters<typeof clearTimeout>[0])
          awake.delete(wake)
          r()
        }
        const t = counters.setTimeout(wake, FRAME_FALLBACK_MS)
        awake.add(wake)
        requestAnimationFrame(wake)
      }),
    now: () => Date.now(),
    sleep,
    about: () => ({
      ...heard(),
      dom: dom !== null,
      alerts: alerts(),
      appState: rn.AppState.currentState,
    }),
    alerts,
    // iOS makes the app `inactive` while a system dialog is over it; Android, `background` behind another window.
    away: () =>
      rn.AppState.currentState === 'inactive' || rn.AppState.currentState === 'background',
  }
  const w = rn.Dimensions.get('window')
  const boot = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  if (!counters.fetch) return
  void serve({
    url: opts.url.replace(/\/$/, ''),
    hello: {
      boot,
      platform: rn.Platform.OS,
      window: { width: w.width, height: w.height, scale: w.scale },
    },
    fetch: counters.fetch,
    sleep,
    handle: async (c: AgentCommand & { id: number }): Promise<AgentResult> => {
      try {
        const value = await run(env, c)
        return value === undefined ? { id: c.id, ok: true } : { id: c.id, ok: true, value }
      } catch (e) {
        const native = e instanceof AgentError && e.native
        const unreached = e instanceof AgentError && e.unreached
        return {
          id: c.id,
          ok: false,
          error: e instanceof Error ? e.message : String(e),
          ...(native ? { native } : {}),
          ...(unreached ? { unreached } : {}),
        }
      }
    },
  })
}

declare function requestAnimationFrame(f: () => void): number
