// A phone session driven by the helper inside the app's test build (speed spec 4, a trial): taps,
// typing, waits, expectations and screen reads go to the app's own code, which answers in
// milliseconds and says when it is idle; everything else (links, relaunches, system dialogs, pickers,
// the camera, notifications, the back key, screenshots) stays with the Maestro session underneath.
// Turned on with the speed profile's `drive: agent` (or TRAZO_DRIVE=agent); the app must start the helper in its test build.

import type { Action, Expect, FlowPermissions, ResolvedStep, Selector } from '@trazo/format'
import { type ElementNode, type Session, type StepResult, textOf } from '@trazo/provider-api'
import type { AgentCommand, AgentNode } from '@trazo/agent-react-native/protocol'
import { AgentFailure, AgentServer } from './agent-server.ts'

/** The port the helper calls by default (the app passes the same to `startTrazoAgent`). */
export const AGENT_PORT = 8735
/** How long after a relaunch or reset the app's code may take to say hello. */
export const HELLO_MS = 20_000
/** How long a screen read waits for the app to be idle before it answers anyway. */
export const TREE_IDLE_MS = 3000
/** How long after a link the helper's screen may take to change before Maestro looks for «Open in …?». */
export const LINK_MS = 2000
/** How long a capture waits for two equal screenshots in a row. */
export const STILL_SHOT_MS = 2000
/** Maestro's own wait for an element to show, matched for taps and typing. */
export const LOOK_MS = 7000
/** The helper's look right after the device moved the screen: what it misses then, the device tries. */
export const AFTER_NATIVE_LOOK_MS = 1000

/** An id of the system, not of the app (`com.android.permissioncontroller:id/…`): the device taps it. */
const systemId = (s: Selector) => typeof s === 'object' && 'id' in s && /[:/]/.test(s.id)

/** What the helper can do itself; the rest of a step goes to Maestro. */
function agentCan(a: Action): boolean {
  if (typeof a !== 'object') return false
  if ('tap' in a) return !systemId(a.tap)
  if ('click' in a) return !systemId(a.click)
  if ('type' in a) return !systemId(a.type.into)
  if ('wait' in a) return 'ms' in a.wait || !systemId(a.wait.for)
  return false
}

/** The screens and modals on the screen (react-native-screens, React Native `Modal`), where they are. */
/**
 * What the native side can slide, on the screen as the helper reads it: each visible native stack
 * (react-native-screens `RNSScreenStack`, by its key) with its top screen, the open modals and the keyboard.
 */
export interface Shape {
  stacks: Record<string, string> // stack key → its top screen's key
  modals: string // the open modals, where they are
  keyboard: string
  images?: string // the images on the screen, where they are: one that is new may still be decoding (native)
}

export function shapeOf(n: AgentNode, keyboard?: number[] | null): Shape {
  const stacks: Record<string, string> = {}
  const modals: string[] = []
  const images: string[] = []
  const walk = (x: AgentNode) => {
    // The helper marks an image whatever its role, with what it shows; a helper from before the mark, by its role.
    if (x.image !== undefined || /Image/.test(x.role))
      images.push(`${x.id ?? ''}=${x.image ?? ''}@${x.bounds.map(Math.round).join(',')}`)
    if (x.role === 'RNSScreenStack') {
      const screens = x.children.filter((c) => /Screen/.test(c.role))
      const top = screens.at(-1)
      stacks[x.key ?? `@${x.bounds.map(Math.round).join(',')}`] = top
        ? `${top.key ?? ''}#${top.id ?? ''}`
        : ''
    }
    if (/ModalHostView/.test(x.role))
      modals.push(`${x.key ?? ''}@${x.bounds.map(Math.round).join(',')}`)
    for (const c of x.children) walk(c)
  }
  walk(n)
  return {
    stacks,
    modals: modals.join(' '),
    keyboard: keyboard ? keyboard.map(Math.round).join(',') : '',
    images: images.join(' '),
  }
}

/**
 * Whether the native side may still be sliding something between two shapes: a stack that stayed on the screen
 * with another top screen (a push, a pop, a replace), a modal that came, went or moved, the keyboard. A stack
 * that only came or went is a tab switched, which the app's JS tabs do not slide.
 */
export function mayMove(before: Shape | undefined, now: Shape | undefined): boolean {
  if (!before || !now) return true
  if (before.modals !== now.modals || before.keyboard !== now.keyboard) return true
  return Object.entries(now.stacks).some(
    ([k, top]) => k in before.stacks && before.stacks[k] !== top,
  )
}

/**
 * Longer than the native side takes to slide a screen or a modal in (iOS: about 0.35 s for a push, 0.5 s for a
 * modal). A screen that came or went, still for this long by the helper's reads, has nothing left to slide.
 */
export const SLIDE_MS = 700

/**
 * Whether a capture waits for two equal screenshots: when the native side may still be sliding (`mayMove`), unless
 * only screens or modals changed and the tree has been the same for `SLIDE_MS` (`stillMs` from the helper's read).
 * The keyboard is not in the tree: a keyboard that came or went always waits.
 */
export function needsStillShots(
  before: Shape | undefined,
  now: Shape | undefined,
  stillMs: number | undefined,
): boolean {
  // An image that is new since the last capture may still be decoding, natively, however still the tree is.
  if (before && now && (before.images ?? '') !== (now.images ?? '')) return true
  if (!mayMove(before, now)) return false
  if (!before || !now || before.keyboard !== now.keyboard) return true
  return stillMs === undefined || stillMs < SLIDE_MS
}

/** iOS asks it when a link to an app's scheme comes from outside while the app is not in front. */
const OPEN_IN = /^(Open in .+\?|¿Abrir en .+\?)$/is

function textsOf(n: ElementNode): string[] {
  return [...(n.text ? [n.text] : []), ...n.children.flatMap(textsOf)]
}

/** The ids on a screen, in order: what a link that arrived changes (not a list that is still loading). */
const idsOf = (n: AgentNode): string => {
  const out: string[] = []
  const walk = (x: AgentNode) => {
    if (x.id) out.push(x.id)
    for (const c of x.children) walk(c)
  }
  walk(n)
  return out.join(' ')
}

/** The helper's node each element came from: what the element does not carry (a text field's mark). */
const fromHelper = new WeakMap<ElementNode, AgentNode>()

function toElement(n: AgentNode): ElementNode {
  const e: ElementNode = { role: n.role, bounds: n.bounds, children: n.children.map(toElement) }
  if (n.id !== undefined) e.id = n.id
  if (n.text !== undefined) e.text = n.text
  fromHelper.set(e, n)
  return e
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()
/** The first element on the screen (some size, inside the window: the tree's root) that the selector names. */
function find(n: ElementNode, sel: Selector): ElementNode | undefined {
  const text = typeof sel === 'string' ? sel : 'text' in sel ? sel.text : undefined
  const id = typeof sel === 'object' && 'id' in sel ? sel.id : undefined
  const [, , ww, wh] = n.bounds ?? [0, 0, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
  const seen = (e: ElementNode) => {
    if (!e.bounds) return false
    const [x, y, w, h] = e.bounds
    return w > 0 && h > 0 && x < ww && y < wh && x + w > 0 && y + h > 0
  }
  const walk = (x: ElementNode, test: (e: ElementNode) => boolean): ElementNode | undefined => {
    if (x !== n && seen(x) && test(x)) return x
    for (const c of x.children) {
      const hit = walk(c, test)
      if (hit) return hit
    }
    return undefined
  }
  if (typeof sel === 'object' && 'contains' in sel) {
    // The smallest on the screen that holds the piece, as the helper's own lookup takes it.
    const piece = norm(sel.contains)
    const holds = (e: ElementNode) => e.text !== undefined && norm(e.text).includes(piece)
    return piece === ''
      ? undefined
      : walk(n, (e) => holds(e) && !e.children.some((c) => walk(c, holds)))
  }
  const byId = id === undefined ? undefined : walk(n, (e) => e.id === id)
  if (byId || text === undefined) return byId
  return walk(n, (e) => e.text !== undefined && norm(e.text) === norm(text))
}

/** The Maestro session underneath, with the bookkeeping of a start it did not do. */
type Under = Session & { launchedOutside?(permissions?: FlowPermissions): Promise<void> }

/** How long after the reset link the reloaded app may take to say hello. */
export const RESET_HELLO_MS = 10_000

export class AgentSession implements Session {
  private phone: Under
  private agent: AgentServer
  private log: (line: string) => void
  /** The helper answered since the app last started; else everything goes to Maestro. */
  private live = false
  /** The last step ended on something of the system (a picker, a dialog): read the screen through Maestro. */
  private native = false
  private stopReverse: (() => Promise<void>) | undefined
  /** Opens a link of the app through the device (`xcrun simctl openurl`, `adb shell am start`). */
  private openLink: ((url: string) => Promise<void>) | undefined
  private scheme: string | undefined
  private platform: 'ios' | 'android' | undefined
  /** `stillShots: always`: every capture waits for two equal screenshots. */
  private alwaysStill = false
  private resetLink: string | undefined
  /** iOS `resetKeychain`: the whole simulator's keychain, before each flow. */
  private keychainReset: (() => Promise<void>) | undefined
  /** The screens and modals of the last screen read, and of the last capture (`shapeOf`). */
  private lastShape: Shape | undefined
  private capturedShape: Shape | undefined
  /** How long the screen had been the same at the last read (the helper's `stillMs`), if that read was idle. */
  private lastStillMs: number | undefined

  constructor(
    phone: Under,
    agent: AgentServer,
    opts: {
      log: (line: string) => void
      stopReverse?: () => Promise<void>
      openLink?: (url: string) => Promise<void>
      scheme?: string
      resetLink?: string
      keychainReset?: () => Promise<void>
      platform?: 'ios' | 'android'
      stillShots?: 'changed' | 'always'
    },
  ) {
    this.phone = phone
    this.agent = agent
    this.log = opts.log
    this.stopReverse = opts.stopReverse
    this.openLink = opts.openLink
    this.scheme = opts.scheme
    this.resetLink = opts.resetLink
    this.platform = opts.platform
    this.alwaysStill = opts.stillShots === 'always'
    this.keychainReset = opts.keychainReset
  }

  /** The helper's reads wait for a still screen: the runner reads once (speed spec 3.8). */
  get stillTree(): boolean {
    return this.live && !this.native && this.lastReadStill
  }

  /** The last screen read came from the helper and found the app idle. */
  private lastReadStill = false

  get profile(): string {
    return this.phone.profile
  }

  async relaunch(start?: Parameters<Session['relaunch']>[0]): Promise<void> {
    const before = this.agent.boot
    // The reset in place (speed spec 3.7), confirmed by the reloaded app's hello: a new start of its code, which
    // wipes what the app keeps before anything of it runs. No reading the screen for the reset page.
    if (
      start?.reset &&
      this.live &&
      this.openLink &&
      this.scheme !== undefined &&
      this.resetLink !== undefined &&
      this.phone.launchedOutside
    ) {
      const t0 = Date.now()
      // The app must be running: a link to a closed app starts it on the reset page, and that start's hello
      // would come before the reset wiped anything.
      const running = await this.agent.send({ cmd: 'ping' }, 1000).then(
        () => true,
        () => false,
      )
      const hello = running
        ? await (async () => {
            const link = this.openLink
            if (!link || this.resetLink === undefined) return undefined
            try {
              if (this.keychainReset) await this.keychainReset()
              await link(`${this.scheme}://${this.resetLink.replace(/^\//, '')}`)
            } catch (e) {
              this.log(
                `the reset link could not be opened: ${e instanceof Error ? e.message : String(e)}`,
              )
              return undefined
            }
            return this.agent.helloAfter(before, RESET_HELLO_MS)
          })()
        : undefined
      if (hello) {
        await this.phone.launchedOutside({})
        this.native = false
        this.capturedShape = undefined
        this.log(`reset in place through the helper in ${Date.now() - t0} ms`)
        return
      }
      this.log(
        running
          ? `reset through the helper: no new start of the app within ${RESET_HELLO_MS / 1000} s; relaunching`
          : "reset through the helper: the app's helper does not answer (the app is not running); relaunching",
      )
    }
    // A relaunch, not the provider's own reset in place.
    await this.phone.relaunch(start?.reset ? { ...start, reset: false } : start)
    // A relaunch and a reset both start the app's code again: its hello says the helper is there. A build with no
    // helper said nothing in an earlier flow: no waiting again, unless a hello came since (then it is there).
    const known = this.absent && this.agent.boot === this.absentBoot
    const hello = await this.agent.helloAfter(before, known ? 0 : HELLO_MS)
    this.live = hello !== undefined
    this.native = false
    this.capturedShape = undefined
    this.lastShape = undefined
    this.lastStillMs = undefined
    if (this.live) {
      if (this.absent) this.log("the app's helper said hello: it drives the app again")
      this.absent = false
    } else if (!known) {
      this.absent = true
      this.absentBoot = this.agent.boot
      this.log(
        `the app's helper did not say hello within ${HELLO_MS / 1000} s: Maestro drives the app, in this flow and the next ones without waiting again (a build without the helper)`,
      )
    }
  }

  /** No hello came after a start; `absentBoot`: the last start heard by then (undefined: none ever). */
  private absent = false
  private absentBoot: string | undefined

  /**
   * What the selector names in the app's tree, waiting for it as the helper's own lookup does (`ms`): a text field
   * (it gets the finger's tap before its text), something else (boxes over a hidden field: the helper hands it to
   * the device), nothing within the wait (the device types, with no second lookup by the helper), or unknown (the
   * helper did not answer: it is left to try).
   */
  private async whatToType(
    selector: Selector,
    ms: number,
  ): Promise<'field' | 'other' | 'absent' | 'unknown'> {
    if (!this.live) return 'unknown'
    const end = Date.now() + ms
    try {
      for (;;) {
        const r = (await this.send({ cmd: 'tree' }, 0, 2000)) as { tree: AgentNode }
        const n = find(toElement(r.tree), selector)
        // The helper marks a text field whatever its accessibility role; a helper from before the mark, by its role.
        if (n !== undefined)
          return fromHelper.get(n)?.input === true || /TextInput/.test(n.role) ? 'field' : 'other'
        if (Date.now() >= end) return 'absent'
        await new Promise((r) => setTimeout(r, 100))
      }
    } catch {
      return 'unknown'
    }
  }

  /** `ms`: the command's own wait; `trip`: what the answer may take beyond it. */
  private async send(c: AgentCommand, ms: number, trip = 5000): Promise<unknown> {
    const t0 = Date.now()
    const value = await this.agent.send(c, ms + trip)
    const { busy, waited } = (value ?? {}) as { busy?: unknown; waited?: unknown }
    this.log(
      `agent ${c.cmd} ${Date.now() - t0} ms${busy ? ` busy ${JSON.stringify(busy)}` : ''}${waited ? ` waited ${JSON.stringify(waited)}` : ''}`,
    )
    return value
  }

  async step(step: ResolvedStep, values: Record<string, string>): Promise<StepResult> {
    if (!this.live) return this.phone.step(step, values)
    const started = Date.now()
    // An action Maestro did may come with a caveat (an iOS `tapNotification`): said with any failure after it.
    let caveat: string | undefined
    const done = (error?: string): StepResult => {
      const r: StepResult =
        error === undefined
          ? { ok: true, ms: Date.now() - started }
          : { ok: false, error, ms: Date.now() - started }
      if (caveat !== undefined) r.caveat = caveat
      return r
    }
    if (step.open !== undefined) {
      const r = await this.open(step, values)
      if (!r.ok) return r
      this.native = false
    }
    // The helper pressed or typed in this step: before the device acts, what the native side animates stops.
    let helperActed = false
    for (const [i, a] of (step.do ?? []).entries()) {
      if (agentCan(a)) {
        // Typing: a finger puts the field in focus, as Maestro's own typing does. From code the keyboard-aware
        // scroll views lifted the screen 7 px less (where the caret went differed), and Android's keyboard did not
        // come up at all; the text then goes in through the helper.
        // Only a real text field: boxes over a hidden one (a PIN) go to the device whole, as Maestro types them; a
        // field that never showed goes to the device too (its own wait and error), with no second lookup here.
        let tapped = false
        if (typeof a === 'object' && 'type' in a) {
          const what = await this.whatToType(
            a.type.into,
            this.native ? AFTER_NATIVE_LOOK_MS : LOOK_MS,
          )
          const { open: _o, expect: _e, ...rest } = step
          if (what === 'absent' || what === 'field') {
            if (helperActed && step.capture !== false) await this.stillBeforeTheDevice()
            helperActed = false
          }
          if (what === 'absent') {
            this.log(
              `action ${i + 1} through the device: ${JSON.stringify(a.type.into)} is not in the app's tree`,
            )
            const r = await this.phone.step({ ...rest, do: [a] }, values)
            caveat = r.caveat ?? caveat
            if (!r.ok) return { ...r, ms: Date.now() - started, ...(caveat ? { caveat } : {}) }
            this.native = true
            continue
          }
          if (what === 'field') {
            const r = await this.phone.step({ ...rest, do: [{ tap: a.type.into }] }, values)
            if (!r.ok) return { ...r, ms: Date.now() - started, ...(caveat ? { caveat } : {}) }
            tapped = true
          }
        }
        const failed = await this.agentAction(a)
        if (failed === undefined) {
          // A wait for a time only: what is in front (a system picker, say) is still in front.
          if (!(typeof a === 'object' && 'wait' in a && 'ms' in a.wait)) {
            this.native = false
            helperActed = true
          }
          continue
        }
        // Right after the device moved the screen (a scroll, a picker), React's layout may not have its new place
        // yet: what the helper finds covered or missing, the device tries, as it would have without the helper.
        // Only a failure from before the helper pressed or typed anything: the app is still as it was.
        // So is one right after the device's tap on the field: the text never went in.
        if (!failed.native && !((this.native || tapped) && failed.unreached))
          return done(`Action ${i + 1}: ${failed.message}`)
        this.log(`action ${i + 1} through the device: ${failed.message}`)
      }
      const { open: _open, expect: _expect, ...rest } = step
      // `capture: false`: nothing of the screen is read, so no screenshots for the still wait either.
      if (helperActed && step.capture !== false) await this.stillBeforeTheDevice()
      helperActed = false
      const r = await this.phone.step({ ...rest, do: [a] }, values)
      caveat = r.caveat ?? caveat
      if (!r.ok) return { ...r, ms: Date.now() - started, ...(caveat ? { caveat } : {}) }
      this.native = true
    }
    for (const e of step.expect ?? []) {
      const failed = await this.check(e, step, values)
      if (failed) return done(failed)
    }
    return done()
  }

  /**
   * `open:` with the app in front, straight through the device: iOS asks no «Open in …?» then (speed spec 3.7),
   * and Maestro's call plus its look for that question cost about 4 s on iOS. The helper's screen says the link
   * arrived; when it does not change within `LINK_MS`, Maestro looks for the question and answers it.
   */
  private async open(step: ResolvedStep, values: Record<string, string>): Promise<StepResult> {
    const started = Date.now()
    if (!this.openLink || this.scheme === undefined || step.open === undefined)
      return this.phone.step({ ...step, do: [], expect: [] }, values)
    const ids = async () =>
      idsOf(((await this.send({ cmd: 'tree', idleMs: 1000 }, 1000)) as { tree: AgentNode }).tree)
    const before = await ids().catch((e: unknown) => e as Error)
    // The helper cannot read the screen (a native alert is up): Maestro opens the link as without it.
    if (before instanceof Error) {
      this.log(`open through Maestro: ${before.message}`)
      const r = await this.phone.step({ ...step, do: [], expect: [] }, values)
      if (r.ok) this.native = true
      return r
    }
    await this.openLink(`${this.scheme}://${step.open.replace(/^\//, '')}`)
    const until = Date.now() + LINK_MS
    while (Date.now() < until) {
      const now: string = await ids().catch(() => before)
      if (now !== before) return { ok: true, ms: Date.now() - started }
      await new Promise((r) => setTimeout(r, 100))
    }
    // The same screen: the link went to it, or iOS asked «Open in …?» because the app was not in front.
    if (this.platform !== 'ios') return { ok: true, ms: Date.now() - started }
    const t = await this.phone.tree()
    const asked = textsOf(t).some((x) => OPEN_IN.test(x))
    const answer = asked ? ['Open', 'Abrir'].find((w) => find(t, w) !== undefined) : undefined
    if (answer) {
      const { open: _o, expect: _e, ...rest } = step
      const r = await this.phone.step({ ...rest, do: [{ tap: answer }] }, values)
      if (!r.ok) return r
    }
    return { ok: true, ms: Date.now() - started }
  }

  /** One action through the helper; undefined when done, else why not (`native`: the device can). */
  private async agentAction(a: Action): Promise<AgentFailure | undefined> {
    const look = this.native ? AFTER_NATIVE_LOOK_MS : LOOK_MS
    try {
      if (typeof a === 'object' && 'tap' in a)
        await this.send({ cmd: 'tap', selector: a.tap, ms: look }, look)
      else if (typeof a === 'object' && 'click' in a)
        await this.send({ cmd: 'tap', selector: a.click, ms: look }, look)
      else if (typeof a === 'object' && 'type' in a)
        await this.send({ cmd: 'type', selector: a.type.into, text: a.type.text, ms: look }, look)
      else if (typeof a === 'object' && 'wait' in a) {
        if ('ms' in a.wait) await new Promise((r) => setTimeout(r, (a.wait as { ms: number }).ms))
        else {
          const { for: sel, timeout = LOOK_MS } = a.wait
          const shown = await this.until(timeout, (t) => find(t, sel) !== undefined)
          // Never in the app's own tree: maybe a native view (an alert, a header); the device looks too.
          if (!shown)
            return new AgentFailure(
              `${JSON.stringify(sel)} did not show in the app's tree within ${timeout / 1000} s.`,
              true,
            )
        }
      }
      return undefined
    } catch (e) {
      return e instanceof AgentFailure
        ? e
        : new AgentFailure(e instanceof Error ? e.message : String(e))
    }
  }

  /**
   * Reads the screen until `test` holds or `ms` pass; whether it held. Each read may take only what is left of
   * `ms`: one that would answer later is given up, and after the first, none starts or counts past `ms`. A
   * `native` failure (a native alert is up) is thrown, for the caller to ask Maestro.
   */
  private async until(ms: number, test: (t: ElementNode) => boolean): Promise<boolean> {
    const end = Date.now() + ms
    for (let first = true; ; first = false) {
      if (!first && Date.now() >= end) return false
      let r: { tree: AgentNode }
      try {
        r = (await this.send({ cmd: 'tree' }, 0, Math.max(end - Date.now(), 1))) as {
          tree: AgentNode
        }
      } catch (e) {
        if (e instanceof AgentFailure && !e.native && Date.now() >= end) return false
        throw e
      }
      // A read that came back late counts only as the first one (a check with no time to wait).
      if (!first && Date.now() > end) return false
      if (test(toElement(r.tree))) return true
      const left = end - Date.now()
      if (left <= 0) return false
      await new Promise((r) => setTimeout(r, Math.min(100, left)))
    }
  }

  private async check(
    e: Expect,
    step: ResolvedStep,
    values: Record<string, string>,
  ): Promise<string | undefined> {
    const maestro = async () => {
      const { open: _open, ...rest } = step
      const r = await this.phone.step({ ...rest, do: [], expect: [e] }, values)
      return r.ok ? undefined : r.error
    }
    // After a native moment the screen is the system's: Maestro checks it.
    if (this.native) return maestro()
    try {
      return await this.checkHere(e, step.capture !== false)
    } catch (x) {
      if (!(x instanceof AgentFailure && x.native)) throw x
      // A native alert is up: the screen is the system's until an action of the app's.
      this.log(`expect through Maestro: ${x.message}`)
      this.native = true
      return maestro()
    }
  }

  /** An expectation on the helper's tree; `kept`: the step is captured, so an error may quote the screen. */
  private async checkHere(e: Expect, kept: boolean): Promise<string | undefined> {
    const ms = ('timeout' in e ? e.timeout : undefined) ?? LOOK_MS
    if ('visible' in e)
      return (await this.until(ms, (t) => find(t, e.visible) !== undefined))
        ? undefined
        : `${JSON.stringify(e.visible)} is not on the screen.`
    if ('notVisible' in e)
      return (await this.until(ms, (t) => find(t, e.notVisible) === undefined))
        ? undefined
        : `${JSON.stringify(e.notVisible)} is still on the screen.`
    if ('text' in e) {
      // Found as Maestro finds it (any case and spacing), then read and compared as it does: exactly.
      let seen = ''
      const ok = await this.until(ms, (t) => {
        const n = find(t, e.text.of)
        seen = n ? textOf(n) : ''
        return n !== undefined && seen === e.text.equals
      })
      if (ok) return undefined
      // `capture: false` (spec 6.4): what the screen shows is kept nowhere, so no error quotes it.
      return kept
        ? `${JSON.stringify(e.text.of)} says "${seen}", not "${e.text.equals}".`
        : `${JSON.stringify(e.text.of)} does not say "${e.text.equals}" (what it says is not kept: capture: false).`
    }
    return undefined
  }

  /**
   * The screen through Maestro, for what the app's tree cannot show (a system question over the app). What
   * Maestro saw stays in front: reads go through it until an action of the app's goes through the helper.
   */
  async deviceTree(): Promise<ElementNode> {
    const t = await this.phone.tree()
    if (this.live) {
      this.native = true
      this.lastShape = undefined
      this.lastStillMs = undefined
      this.lastReadStill = false
    }
    return t
  }

  /** The screen once the app is idle (up to 3 s), from the app's own code; through Maestro after a native moment. */
  async tree(): Promise<ElementNode> {
    if (!this.live || this.native) {
      // A read through Maestro: the next capture cannot trust what the helper saw before.
      this.lastShape = undefined
      this.lastStillMs = undefined
      this.lastReadStill = false
      return this.phone.tree()
    }
    try {
      const r = (await this.send({ cmd: 'tree', idleMs: TREE_IDLE_MS }, TREE_IDLE_MS)) as {
        tree: AgentNode
        busy?: unknown
        stillMs?: number
        keyboard?: number[]
      }
      this.lastShape = shapeOf(r.tree, r.keyboard)
      this.lastReadStill = r.busy === undefined
      this.lastStillMs = r.busy === undefined ? r.stillMs : undefined
      return toElement(r.tree)
    } catch (e) {
      this.log(
        `the app's helper did not give the screen (${e instanceof Error ? e.message : String(e)}); read through Maestro`,
      )
      this.lastShape = undefined
      this.lastStillMs = undefined
      this.lastReadStill = false
      return this.phone.tree()
    }
  }

  /**
   * The device's screenshot once two in a row are the same, up to `STILL_SHOT_MS`: the helper sees what the
   * app's code lays out, not what the native side animates (a screen sliding in was caught half way on Android).
   */
  /**
   * Two equal screenshots in a row, up to `STILL_SHOT_MS`: before the device acts right after the helper did. The
   * helper settles on what React lays out; what the native side still animates (the keyboard, a keyboard-aware
   * scroll view's spacer, both on the UI thread) Maestro waits for after its own commands, so it must have
   * stopped here too, or Maestro's next look (a `scroll: {to}`) sees it half way.
   */
  private async stillBeforeTheDevice(): Promise<void> {
    const t0 = Date.now()
    const until = t0 + STILL_SHOT_MS
    // Each screenshot gets only what is left of the wait; one that would come later is not waited for.
    const shotBy = async (): Promise<Uint8Array | undefined> => {
      const left = until - Date.now()
      if (left <= 0) return undefined
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<undefined>((r) => {
        timer = setTimeout(() => r(undefined), left)
        timer.unref()
      })
      const taken = this.phone.screenshot().catch(() => undefined)
      return await Promise.race([taken, late]).finally(() => clearTimeout(timer))
    }
    let shot = await shotBy()
    for (let n = 2; shot; n++) {
      const next = await shotBy()
      if (!next || Buffer.from(next).equals(Buffer.from(shot))) {
        this.log(
          `still before the device: ${next ? n : n - 1} shots ${Date.now() - t0} ms${next ? '' : ' (time up)'}`,
        )
        return
      }
      shot = next
    }
    this.log(`still before the device: no screenshot within ${STILL_SHOT_MS} ms`)
  }

  async screenshot(): Promise<Uint8Array> {
    // No helper: Maestro's capture as is, which waited for a still screen itself.
    if (!this.live) return this.phone.screenshot()
    const t0 = Date.now()
    // Only after a screen came or went (a push, a tab, a modal): that is what the native side slides. The same
    // screens as at the last capture, read once the helper said nothing moved, have nothing to slide.
    // And not after one that has been still for longer than a slide (`needsStillShots`).
    const helper = !this.alwaysStill && this.live && !this.native
    const moved = mayMove(this.capturedShape, this.lastShape)
    const same = helper && !needsStillShots(this.capturedShape, this.lastShape, this.lastStillMs)
    this.capturedShape = this.lastShape
    let shot = await this.phone.screenshot()
    if (same) {
      this.log(
        `still 1 shot ${Date.now() - t0} ms (${moved ? `the screen was still for ${this.lastStillMs} ms, past a slide` : 'nothing the native side slides'})`,
      )
      return shot
    }
    const until = Date.now() + STILL_SHOT_MS
    for (let n = 2; ; n++) {
      const next = await this.phone.screenshot()
      if (Buffer.from(next).equals(Buffer.from(shot)) || Date.now() >= until) {
        this.log(`still ${n} shots ${Date.now() - t0} ms`)
        return next
      }
      shot = next
    }
  }

  async read(selector: Selector): Promise<string> {
    if (!this.live || this.native) return this.phone.read(selector)
    const t = await this.tree()
    const n = find(t, selector)
    if (!n) return this.phone.read(selector)
    // What it shows, its children's text included (an id on a view that holds a text), as Maestro's read gives it.
    return textOf(n)
  }

  replay(flows: ResolvedStep[][]): ReturnType<Session['replay']> {
    return this.phone.replay(flows)
  }

  async stop(): Promise<void> {
    await this.agent.close().catch(() => {})
    // The device's settings go back without waiting for `adb reverse` to go.
    await Promise.all([this.stopReverse?.().catch(() => {}), this.phone.stop()])
  }
}

/** Opens the helper's server and wraps the Maestro session; on Android the emulator reaches it through `adb reverse`. */
export async function withAgent(
  phone: Session,
  opts: {
    platform: 'ios' | 'android'
    device: string
    appId: string
    scheme?: string
    resetLink?: string
    keychain?: boolean // iOS `resetKeychain`
    stillShots?: 'changed' | 'always'
    log: (line: string) => void
    exec: (cmd: string, args: string[]) => Promise<string>
    port?: number
  },
): Promise<Session> {
  const port = opts.port ?? AGENT_PORT
  let agent: AgentServer
  try {
    agent = await AgentServer.open(port)
  } catch (e) {
    // The helper is the default: what keeps it from starting leaves the target to Maestro, as before it.
    // Taken: by another target's session in this run, or by another program. The helper calls one port only.
    opts.log(
      (e as NodeJS.ErrnoException).code === 'EADDRINUSE'
        ? `port ${port} for the app's helper is taken (another phone target of this run, or another program); this target goes through Maestro alone`
        : `the app's helper could not listen on port ${port} (${e instanceof Error ? e.message : String(e)}); this target goes through Maestro alone`,
    )
    return phone
  }
  let stopReverse: (() => Promise<void>) | undefined
  if (opts.platform === 'android') {
    try {
      await opts.exec('adb', ['-s', opts.device, 'reverse', `tcp:${port}`, `tcp:${port}`])
    } catch (e) {
      // No session will own the server: it closes here, or it would keep the port. Maestro drives as before.
      await agent.close().catch(() => {})
      opts.log(
        `adb reverse for the app's helper failed (${e instanceof Error ? e.message : String(e)}); this target goes through Maestro alone`,
      )
      return phone
    }
    stopReverse = async () => {
      await opts.exec('adb', ['-s', opts.device, 'reverse', '--remove', `tcp:${port}`])
    }
  }
  opts.log(`the app's helper is driven on port ${port} (drive: agent)`)
  const { platform, device, appId, exec } = opts
  const openLink = async (url: string) => {
    if (platform === 'ios') await exec('xcrun', ['simctl', 'openurl', device, url])
    else
      await exec('adb', [
        '-s',
        device,
        'shell',
        `am start -a android.intent.action.VIEW -d '${url.replaceAll("'", "'\\''")}' ${appId}`,
      ])
  }
  return new AgentSession(phone, agent, {
    log: opts.log,
    platform,
    ...(opts.stillShots ? { stillShots: opts.stillShots } : {}),
    ...(stopReverse ? { stopReverse } : {}),
    openLink,
    ...(opts.scheme === undefined ? {} : { scheme: opts.scheme }),
    ...(opts.resetLink === undefined ? {} : { resetLink: opts.resetLink }),
    ...(opts.keychain
      ? {
          keychainReset: async () =>
            void (await exec('xcrun', ['simctl', 'keychain', device, 'reset'])),
        }
      : {}),
  })
}
