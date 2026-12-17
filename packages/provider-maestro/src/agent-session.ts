// A phone session driven by the helper inside the app's test build (speed spec 4, a trial): taps,
// typing, waits, expectations and screen reads go to the app's own code, which answers in
// milliseconds and says when it is idle; everything else (links, relaunches, system dialogs, pickers,
// the camera, notifications, the back key, screenshots) stays with the Maestro session underneath.
// Turned on with TRAZO_DRIVE=agent while it is a trial; the app must start the helper in its test build.

import type { Action, Expect, ResolvedStep, Selector } from '@trazo/format'
import type { ElementNode, Session, StepResult } from '@trazo/provider-api'
import type { AgentCommand, AgentNode } from '@trazo/agent-react-native/protocol'
import { AgentFailure, AgentServer } from './agent-server.ts'

/** The port the helper calls by default (the app passes the same to `startTrazoAgent`). */
export const AGENT_PORT = 8735
/** How long after a relaunch or reset the app's code may take to say hello. */
export const HELLO_MS = 20_000
/** How long a screen read waits for the app to be idle before it answers anyway. */
export const TREE_IDLE_MS = 3000
/** How long a capture waits for two equal screenshots in a row. */
export const STILL_SHOT_MS = 2000
/** Maestro's own wait for an element to show, matched for taps and typing. */
export const LOOK_MS = 7000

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

function toElement(n: AgentNode): ElementNode {
  const e: ElementNode = { role: n.role, bounds: n.bounds, children: n.children.map(toElement) }
  if (n.id !== undefined) e.id = n.id
  if (n.text !== undefined) e.text = n.text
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
  const byId = id === undefined ? undefined : walk(n, (e) => e.id === id)
  if (byId || text === undefined) return byId
  return walk(n, (e) => e.text !== undefined && norm(e.text) === norm(text))
}

export class AgentSession implements Session {
  private phone: Session
  private agent: AgentServer
  private log: (line: string) => void
  /** The helper answered since the app last started; else everything goes to Maestro. */
  private live = false
  /** The last step ended on something of the system (a picker, a dialog): read the screen through Maestro. */
  private native = false
  private stopReverse: (() => Promise<void>) | undefined

  constructor(
    phone: Session,
    agent: AgentServer,
    log: (line: string) => void,
    stopReverse?: () => Promise<void>,
  ) {
    this.phone = phone
    this.agent = agent
    this.log = log
    this.stopReverse = stopReverse
  }

  get profile(): string {
    return this.phone.profile
  }

  async relaunch(start?: Parameters<Session['relaunch']>[0]): Promise<void> {
    const before = this.agent.boot
    await this.phone.relaunch(start)
    // A relaunch and a reset both start the app's code again: its hello says the helper is there.
    const hello = await this.agent.helloAfter(before, HELLO_MS)
    this.live = hello !== undefined
    this.native = false
    if (!this.live)
      this.log(
        `the app's helper did not say hello within ${HELLO_MS / 1000} s; this flow goes through Maestro alone`,
      )
  }

  private send(c: AgentCommand, ms: number): Promise<unknown> {
    // The command's own wait, and some for the trip.
    return this.agent.send(c, ms + 5000)
  }

  async step(step: ResolvedStep, values: Record<string, string>): Promise<StepResult> {
    if (!this.live) return this.phone.step(step, values)
    const started = Date.now()
    const done = (error?: string): StepResult =>
      error === undefined
        ? { ok: true, ms: Date.now() - started }
        : { ok: false, error, ms: Date.now() - started }
    // A link goes through the device, as before; the step's actions follow here.
    if (step.open !== undefined) {
      const r = await this.phone.step({ ...step, do: [], expect: [] }, values)
      if (!r.ok) return r
      this.native = false
    }
    for (const [i, a] of (step.do ?? []).entries()) {
      if (agentCan(a)) {
        const failed = await this.agentAction(a)
        if (failed === undefined) {
          this.native = false
          continue
        }
        if (!failed.native) return done(`Action ${i + 1}: ${failed.message}`)
        this.log(`action ${i + 1} through the device: ${failed.message}`)
      }
      const { open: _open, expect: _expect, ...rest } = step
      const r = await this.phone.step({ ...rest, do: [a] }, values)
      if (!r.ok) return { ...r, ms: Date.now() - started }
      this.native = true
    }
    for (const e of step.expect ?? []) {
      const failed = await this.check(e, step, values)
      if (failed) return done(failed)
    }
    return done()
  }

  /** One action through the helper; undefined when done, else why not (`native`: the device can). */
  private async agentAction(a: Action): Promise<AgentFailure | undefined> {
    try {
      if (typeof a === 'object' && 'tap' in a)
        await this.send({ cmd: 'tap', selector: a.tap, ms: LOOK_MS }, LOOK_MS)
      else if (typeof a === 'object' && 'click' in a)
        await this.send({ cmd: 'tap', selector: a.click, ms: LOOK_MS }, LOOK_MS)
      else if (typeof a === 'object' && 'type' in a)
        await this.send(
          { cmd: 'type', selector: a.type.into, text: a.type.text, ms: LOOK_MS },
          LOOK_MS,
        )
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

  /** Reads the screen until `test` holds or `ms` pass; whether it held. */
  private async until(ms: number, test: (t: ElementNode) => boolean): Promise<boolean> {
    const end = Date.now() + ms
    for (;;) {
      const r = (await this.send({ cmd: 'tree' }, 2000)) as { tree: AgentNode }
      if (test(toElement(r.tree))) return true
      if (Date.now() >= end) return false
      await new Promise((r) => setTimeout(r, 100))
    }
  }

  private async check(
    e: Expect,
    step: ResolvedStep,
    values: Record<string, string>,
  ): Promise<string | undefined> {
    // After a native moment the screen is the system's: Maestro checks it.
    if (this.native) {
      const { open: _open, ...rest } = step
      const r = await this.phone.step({ ...rest, do: [], expect: [e] }, values)
      return r.ok ? undefined : r.error
    }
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
      let seen = ''
      const ok = await this.until(ms, (t) => {
        const n = find(t, e.text.of)
        seen = n?.text ?? ''
        return n !== undefined && norm(seen) === norm(e.text.equals)
      })
      return ok ? undefined : `${JSON.stringify(e.text.of)} says "${seen}", not "${e.text.equals}".`
    }
    return undefined
  }

  /** The screen once the app is idle (up to 3 s), from the app's own code; through Maestro after a native moment. */
  async tree(): Promise<ElementNode> {
    if (!this.live || this.native) return this.phone.tree()
    try {
      const r = (await this.send({ cmd: 'tree', idleMs: TREE_IDLE_MS }, TREE_IDLE_MS)) as {
        tree: AgentNode
      }
      return toElement(r.tree)
    } catch (e) {
      this.log(
        `the app's helper did not give the screen (${e instanceof Error ? e.message : String(e)}); read through Maestro`,
      )
      return this.phone.tree()
    }
  }

  /**
   * The device's screenshot once two in a row are the same, up to `STILL_SHOT_MS`: the helper sees what the
   * app's code lays out, not what the native side animates (a screen sliding in was caught half way on Android).
   */
  async screenshot(): Promise<Uint8Array> {
    let shot = await this.phone.screenshot()
    const until = Date.now() + STILL_SHOT_MS
    for (;;) {
      const next = await this.phone.screenshot()
      if (Buffer.from(next).equals(Buffer.from(shot)) || Date.now() >= until) return next
      shot = next
    }
  }

  async read(selector: Selector): Promise<string> {
    if (!this.live || this.native) return this.phone.read(selector)
    const t = await this.tree()
    const n = find(t, selector)
    if (!n) return this.phone.read(selector)
    return n.text ?? ''
  }

  replay(flows: ResolvedStep[][]): ReturnType<Session['replay']> {
    return this.phone.replay(flows)
  }

  async stop(): Promise<void> {
    await this.agent.close().catch(() => {})
    await this.stopReverse?.().catch(() => {})
    await this.phone.stop()
  }
}

/** Opens the helper's server and wraps the Maestro session; on Android the emulator reaches it through `adb reverse`. */
export async function withAgent(
  phone: Session,
  opts: {
    platform: 'ios' | 'android'
    device: string
    log: (line: string) => void
    exec: (cmd: string, args: string[]) => Promise<string>
    port?: number
  },
): Promise<Session> {
  const port = opts.port ?? AGENT_PORT
  const agent = await AgentServer.open(port)
  let stopReverse: (() => Promise<void>) | undefined
  if (opts.platform === 'android') {
    await opts.exec('adb', ['-s', opts.device, 'reverse', `tcp:${port}`, `tcp:${port}`])
    stopReverse = async () => {
      await opts.exec('adb', ['-s', opts.device, 'reverse', '--remove', `tcp:${port}`])
    }
  }
  opts.log(`the app's helper is driven on port ${port} (TRAZO_DRIVE=agent)`)
  return new AgentSession(phone, agent, opts.log, stopReverse)
}
