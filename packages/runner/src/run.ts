// One run: flows in order on one platform, one session per app or site target kept for the whole
// run, and a screenshot and element tree after every step.

import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { diffImages } from '@trazo/diff'
import { imageSize, maskRects } from '@trazo/diff/masks'
import {
  type CaptureStatus,
  type Config,
  type Flow,
  loadFlows,
  type Platform,
  type ResolvedStep,
  FULL,
  resolve,
  type Selector,
  Shortcuts,
  type SpeedProfile,
  type TargetConfig,
} from '@trazo/format'
import {
  type ElementNode,
  findBy,
  type Provider,
  type Session,
  type StepResult,
  toText,
} from '@trazo/provider-api'
import { runBackend } from './backend.ts'
import { type Commit, commits } from './commits.ts'
import { siteScreen } from './screens.ts'
import { impossiblePath } from './guard.ts'
import { createServers } from './servers.ts'
import { statusOf } from './status.ts'
import { asValue, atPath, fillStep, maskDeep, maskText, savers, ValueError } from './values.ts'

export type StepPlatform = Platform | 'backend'
export type StepOutcome = 'ok' | 'failed' | 'not-run'

/** image and tree: object hashes in the store. */
export interface StepRecord {
  flow: string // the flow whose file holds the step
  index: number
  target: string
  screen?: string
  platform: StepPlatform
  profile?: string
  result: StepOutcome
  ms: number
  error?: string
  url?: string // a site's address after the step; a backend step's request (`GET /path`, `run: <command>`)
  image?: string
  tree?: string
  masks?: [x: number, y: number, w: number, h: number][] // image pixels, from the step's `mask:`
  replaces?: string[]
  status?: CaptureStatus // what the capture shows; left out when `ok`
  captured?: false // the step says `capture: false`: no tree and no screenshot were taken
  note?: string // the step's `note:`
}

export type FlowOutcome = 'ok' | 'failed' | 'interrupted'

export interface FlowResult {
  name: string
  result: FlowOutcome
  steps: StepRecord[]
}

export interface RunResult {
  runId: string
  runDir: string
  result: FlowOutcome
  speed: SpeedProfile
  /** The signal that interrupted the run. */
  signal?: 'SIGINT' | 'SIGTERM'
  /** Why the run stopped early: an error that was not a step's own failure (a store write, say). */
  error?: string
  flows: FlowResult[]
  /** Flows not run on this platform: none of their own steps runs on it, so passing proves nothing. */
  skipped?: { name: string; reason: string }[]
  replay: string[] // files in the run folder
  /** With the config's `network.allow`: the requests web sessions aborted, by host. */
  blocked?: { requests: number; hosts: Record<string, number> }
}

/**
 * What the runner needs from the store. `@trazo/store` implements it. `pid` is this process, so a
 * reader can tell a run whose process died (kill -9, a crash) from one still running.
 */
export interface StoreWriter {
  dir: string
  put(bytes: Uint8Array, ext: string): string // the object's hash
  putImage(png: Uint8Array): Promise<string> // a screenshot; its name
  /**
   * Optional, for speed: a screenshot's name at once, its file finished in the background
   * (`@trazo/store` keeps the PNG at once and writes the WebP later). `flushImages` waits for them.
   */
  keepImage?(png: Uint8Array): string
  flushImages?(): Promise<void>
  createRun(run: {
    id: string
    started: string
    machine: string
    platform: Platform
    pid: number
    speed: string
  }): void
  addCommit(runId: string, commit: Commit): void
  addFlowRun(runId: string, flow: { name: string; hash: string }): number
  addStep(flowRunId: number, step: StepRecord): void
  finishFlowRun(flowRunId: number, result: FlowOutcome): void
  finishRun(runId: string, result: FlowOutcome, finished: string): void
  /**
   * The screen's accepted capture, for its landmarks (spec 6.4): the arrival check uses them when
   * the step lists none. Optional: without it only the flow's own landmarks are checked.
   */
  accepted?(
    target: string,
    screen: string,
    profile: string,
  ): { landmarks?: Selector[] | null; run?: string | null } | undefined
}

export interface RunOptions {
  config: Config
  flows: string[]
  platform: Platform
  device?: string
  from?: number // 1-based, one flow only
  to?: number
  providers: Record<string, Provider> // by name: "maestro", "playwright"
  store: StoreWriter
  log?: (line: string) => void
  onStep?: (step: StepRecord) => void // each captured step as it finishes, for live output
  /** How long the arrival check waits; tests shorten it. Default 5000 ms. */
  arrivalMs?: number
  /** How long a capture waits for the screen to stand still. Default 3000 ms. */
  settleMs?: number
  /** The environment the config was applied for (`applyEnvironment`); undefined without environments. */
  env?: string | undefined
  /** The environment's values: every flow starts with them, as if saved. */
  values?: Record<string, string>
  /** Secret values -> their variable's name. The run log, replay files and errors show `<secret NAME>`. */
  secrets?: ReadonlyMap<string, string>
  /** The speed profile (`speedProfile`); `full` when left out. */
  speed?: SpeedProfile
}

/**
 * A flow runs on the default environment, and on the others only when it lists them. The flows it
 * pulls in (`from:`, `use:`, and theirs) run too, so each of their files must list it as well:
 * whoever reads a flow sees every environment its steps can reach.
 */
export function allowedOn(
  flow: Flow,
  env: string | undefined,
  config: Config,
  flows?: ReadonlyMap<string, Flow>,
): string | undefined {
  if (env === undefined || !config.environments) return undefined
  const e = config.environments[env]
  if (!e) return `There is no environment named \`${env}\`.`
  if ((e.default || e.allFlows) && !e.protected) return undefined
  const def = Object.values(config.environments).find((x) => x.default)?.name
  const queue: { f: Flow; via?: string }[] = [{ f: flow }]
  const seen = new Set<string>()
  for (let i = 0; i < queue.length; i++) {
    const item = queue[i]
    if (!item || seen.has(item.f.name)) continue
    const { f, via } = item
    seen.add(f.name)
    if (!f.environments?.includes(env)) {
      const lists = f.environments?.length
        ? ` and ${f.environments.map((x) => `\`${x}\``).join(', ')}`
        : ''
      return `The flow \`${f.name}\`${via ? ` (pulled in by ${via})` : ''} does not list \`${env}\` in \`environments:\`; it runs only on \`${def}\`${lists}.`
    }
    const pulled: { name: string; how: string }[] = []
    if (f.from) pulled.push({ name: f.from.flow, how: 'from:' })
    for (const step of f.steps)
      if (step.use !== undefined) pulled.push({ name: step.use, how: 'use:' })
    for (const p of pulled) {
      const next = flows?.get(p.name)
      if (next) queue.push({ f: next, via: `\`${f.name}\` through \`${p.how}\`` })
    }
  }
  return undefined
}

/**
 * A flow with `fontScale:` sets a phone's system text size, which a browser does not have: on the web
 * it is refused, with the sentence that says how large text is tested there. Undefined elsewhere.
 */
export function phoneTextOnly(flow: Flow, platform: Platform): string | undefined {
  if (platform !== 'web' || flow.fontScale === undefined) return undefined
  return `\`${flow.name}\` sets \`fontScale\`, a phone's system text size, which a browser does not have: run it with --platform ios or android. On the web, large text is tested with a narrow window, such as \`--viewport 320x800\`.`
}

/**
 * A flow with `needs:` reads values the flow that pulls it in saves, so it never runs alone: the
 * sentence that says so, with the flows that run it (those that pull it in, or pull in one that
 * does, and need nothing themselves). A shortcut is run through the flows that use its flow.
 * Undefined for a flow that can run alone.
 */
export function needsCaller(flow: Flow, flows: ReadonlyMap<string, Flow>): string | undefined {
  if (!flow.needs?.length) return undefined
  const pulls = (f: Flow, name: string) =>
    f.from?.flow === name || f.steps.some((s) => s.use === name)
  const runners = new Set<string>()
  const seen = new Set<string>()
  const queue = [flow.shortcut ?? flow.name]
  for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
    if (seen.has(name)) continue
    seen.add(name)
    for (const f of flows.values()) {
      if (!pulls(f, name)) continue
      if (f.needs?.length) queue.push(f.name)
      else runners.add(f.name)
    }
  }
  const values = flow.needs.map((v) => `\`${v}\``).join(', ')
  const list = [...runners].sort()
  return `\`${flow.name}\` needs ${values} from a flow that uses it; ${list.length ? `run one of those: ${list.join(', ')}` : 'no flow uses it yet'}.`
}

/**
 * Whether the flow, or a flow it pulls in through `use:` or `from:` (at any depth), has `after: relaunch`. A flow
 * that only uses others has no step of its own in the resolved list, so its flag is looked up here.
 */
export function relaunchAfter(flows: ReadonlyMap<string, Flow>, name: string): boolean {
  const seen = new Set<string>()
  const queue = [name]
  for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
    if (seen.has(n)) continue
    seen.add(n)
    const f = flows.get(n)
    if (!f) continue
    if (f.after === 'relaunch') return true
    if (f.from) queue.push(f.from.flow)
    for (const st of f.steps) if (st.use !== undefined) queue.push(st.use)
  }
  return false
}

const ARRIVAL_MS = 5000
const SETTLE_MS = 3000
const SETTLE_POLL_MS = 150
/** How long the last tree read took, by session: `settle: quick` waits only the rest of SETTLE_POLL_MS. */
const readMs = new WeakMap<Session, number>()
/** On a signal, how long the sessions get to stop, and how long the caller gets to print. */
const STOP_MS = 10_000
const EXIT_GRACE_MS = 1000

/** Thrown inside the run once a signal arrived, to leave the loop. */
class Interrupted extends Error {}

interface Open {
  session?: Session
  error?: string
  ran: ResolvedStep[][] // per flow, the steps as they ran, values filled in, for the replay file
}

export function newRunId(now = new Date()): string {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace('T', '-')
    .replace(/\.\d+Z$/, '')
  return `${stamp}-${Math.random().toString(36).slice(2, 6)}`
}

export async function run(opts: RunOptions): Promise<RunResult> {
  const { config, platform, store } = opts
  // A config with environments runs only once one is applied (applyEnvironment): `env` names it.
  if (config.environments && opts.env === undefined)
    throw new Error(
      'This config has environments: apply one first (applyEnvironment) and pass its name as `env`.',
    )
  const secrets = opts.secrets ?? new Map<string, string>()
  const hide = (text: string) => maskText(text, secrets)
  const runId = newRunId()
  const runDir = join(resolvePath(config.dir, config.store), 'runs', runId)
  mkdirSync(runDir, { recursive: true })
  const logFile = join(runDir, 'run.log')
  const log = (text: string) => {
    const line = hide(text)
    appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`)
    opts.log?.(line)
  }
  if (opts.env !== undefined) log(`environment ${opts.env}`)
  const speed = opts.speed ?? FULL
  log(
    `speed ${speed.name}: shortcuts ${speed.shortcuts}, animations ${speed.animations}, settle ${speed.settle}, start ${speed.start}, drive ${speed.drive}, stillShots ${speed.stillShots}, captureSave ${speed.captureSave}`,
  )
  const quick = speed.settle === 'quick'

  const { flows } = loadFlows(config)
  for (const name of opts.flows) {
    const flow = flows.get(name)
    if (!flow) throw new Error(`There is no flow named \`${name}\`.`)
    // Before any server starts: a flow never reaches an environment it does not list.
    const refused = allowedOn(flow, opts.env, config, flows) ?? needsCaller(flow, flows)
    if (refused) throw new Error(refused)
  }
  if ((opts.from !== undefined || opts.to !== undefined) && opts.flows.length !== 1)
    throw new Error('`--from` and `--to` work on one flow at a time.')

  const servers = createServers(config.dir, runDir, log)
  const sessions = new Map<string, Open>()
  const result: RunResult = { runId, runDir, result: 'ok', speed, flows: [], replay: [] }
  // Which flow each whole `use:` runs: the flow or its shortcut, decided in run order.
  const shortcuts = new Shortcuts(flows, platform, speed.shortcuts)
  // With `network.allow` the run always says what it blocked, also when nothing.
  if (config.network) result.blocked = { requests: 0, hosts: {} }

  // Per app target, how the flow before that relaunched it started (`''`: as the provider's default) and
  // whether it passed: with `start: reset`, a flow that starts alike after one that passed is reset in place
  // (speed spec 3.7).
  const lastStart = new Map<string, { start: string; ok: boolean }>()

  // Ending: the replay files, then every session and server, once, on any way out. With a limit (a signal),
  // each wait of the ending lasts at most that long, also one that began before the signal came.
  let ending: Promise<void> | undefined
  let cut: number | undefined
  let signalled = () => {}
  const signal = new Promise<void>((r) => {
    signalled = r
  })
  const bounded = async (p: Promise<unknown>) => {
    if (cut === undefined) await Promise.race([p, signal])
    if (cut !== undefined) await Promise.race([p, new Promise((r) => setTimeout(r, cut).unref())])
  }
  const end = (limit?: number) => {
    if (limit !== undefined && cut === undefined) {
      cut = limit
      signalled()
    }
    ending ??= (async () => {
      for (const [name, open] of sessions) {
        if (!open.session) continue
        for (const [host, n] of Object.entries(open.session.blocked?.() ?? {})) {
          result.blocked ??= { requests: 0, hosts: {} }
          result.blocked.requests += n
          result.blocked.hosts[host] = (result.blocked.hosts[host] ?? 0) + n
        }
        try {
          const file = open.session.replay(open.ran)
          if (file) {
            writeFileSync(join(runDir, file.file), hide(file.content))
            result.replay.push(join(runDir, file.file))
          }
        } catch (e) {
          log(`replay for ${name} not written: ${message(e)}`)
        }
        await bounded(open.session.stop().catch((e: unknown) => log(`stop ${name}: ${message(e)}`)))
      }
      await servers.stop().catch((e: unknown) => log(`servers not stopped: ${message(e)}`))
      // The screenshots' WebP still being written: the step rows already name them, and each is
      // on disk as its PNG until then, so a cut here loses nothing. A PNG left behind is only bigger.
      const images = store.flushImages?.()
      if (images)
        await bounded(
          images.catch((e: unknown) => log(`screenshots not all made WebP: ${message(e)}`)),
        )
    })()
    return ending
  }

  // Ctrl-C and SIGTERM: the run and its current flow are marked interrupted at once (the steps
  // already done are in the store), then sessions and servers stop as at a normal end. A second
  // signal leaves at once.
  let created = false
  let flowRunNow: number | undefined
  let flowNow: FlowResult | undefined
  // The step under way, until it is written: an error that ends the run is written on it.
  let stepNow: { record: StepRecord; keep: (r: StepRecord) => void } | undefined
  const onSignal = (signal: 'SIGINT' | 'SIGTERM') => {
    const code = signal === 'SIGINT' ? 130 : 143
    if (result.signal) process.exit(code)
    result.signal = signal
    result.result = 'interrupted'
    log(`${signal}: the run is interrupted`)
    try {
      if (flowRunNow !== undefined) store.finishFlowRun(flowRunNow, 'interrupted')
      if (created) store.finishRun(runId, 'interrupted', new Date().toISOString())
    } catch (e) {
      log(`the interruption was not recorded: ${message(e)}`)
    }
    // The caller may print its last lines; a step that never returns must not keep the process.
    void end(STOP_MS).finally(() => setTimeout(() => process.exit(code), EXIT_GRACE_MS))
  }
  const onInt = () => onSignal('SIGINT')
  const onTerm = () => onSignal('SIGTERM')
  process.on('SIGINT', onInt)
  process.on('SIGTERM', onTerm)
  let thrown: unknown
  /** Ends the run as failed on an error that was not a step's own failure. */
  const stopped = (error: string) => {
    result.result = 'failed'
    result.error = hide(error)
    log(`the run stopped: ${error}`)
    if (flowNow) flowNow.result = 'failed'
    try {
      if (stepNow) {
        const { record, keep } = stepNow
        record.result = 'failed'
        record.error = `The run stopped here: ${hide(error)}`
        keep(record)
      }
    } catch (e) {
      log(`the step that stopped the run was not recorded: ${message(e)}`)
    }
    try {
      if (flowRunNow !== undefined) store.finishFlowRun(flowRunNow, 'failed')
    } catch (e) {
      log(`the flow that stopped the run was not recorded: ${message(e)}`)
    }
  }
  /** After every wait: leave the loop once a signal came. */
  const check = () => {
    if (result.signal) throw new Interrupted()
  }

  try {
    await servers.start(
      (config.servers ?? []).filter((s) => !s.platforms || s.platforms.includes(platform)),
    )
    check()
    store.createRun({
      id: runId,
      started: new Date().toISOString(),
      machine: hostname(),
      platform,
      pid: process.pid,
      speed: speed.name,
    })
    created = true
    for (const c of await commits(config.repos, config.dir, log)) store.addCommit(runId, c)
    check()

    const sessionFor = async (target: TargetConfig): Promise<Open> => {
      let open = sessions.get(target.name)
      if (open) return open
      open = { ran: [] }
      sessions.set(target.name, open)
      const on: Platform = target.kind === 'app' ? platform : 'web'
      const providerName = target.kind === 'app' ? config.providers[platform] : 'playwright'
      const provider = opts.providers[providerName]
      if (!provider) {
        open.error = `The provider \`${providerName}\` is not available.`
        return open
      }
      try {
        const startOpts = {
          runDir,
          stateDir: resolvePath(config.dir, config.store),
          log,
          configDir: config.dir,
          physical: config.devices?.physical ?? 'allow',
          ...(config.network ? { network: config.network } : {}),
          speed: {
            animations: speed.animations,
            settle: speed.settle,
            drive: speed.drive,
            stillShots: speed.stillShots,
          },
        }
        open.session = await provider.start(
          target,
          on,
          opts.device === undefined ? startOpts : { ...startOpts, device: opts.device },
        )
        log(`session ${target.name}: ${open.session.profile}`)
        // A signal while it started: the ending may already have passed this session.
        if (result.signal) {
          await open.session.stop().catch(() => {})
          delete open.session
          open.error = 'The run was interrupted.'
        }
      } catch (e) {
        open.error = `The ${providerName} session for \`${target.name}\` did not start: ${message(e)}`
      }
      return open
    }

    // The deep-link guard runs once per run per target and route.
    const guarded = new Set<string>()
    // Screens whose landmarks from an accepted capture were named in the log already.
    const told = new Set<string>()
    for (const name of opts.flows) {
      const flow = flows.get(name)
      if (!flow) continue
      // A flow whose own steps all have an `only:` without this platform would run just its `from:`
      // flow here and count as passed. It is left out and named instead.
      if (!flow.steps.some((s) => s.only === undefined || s.only.includes(platform))) {
        const reason = `none of its own steps runs on ${platform}`
        log(`flow ${name}: skipped, ${reason}`)
        result.skipped ??= []
        result.skipped.push({ name, reason })
        continue
      }
      const steps = resolve(name, flows, platform, shortcuts)
      const from = opts.from ?? 1
      const to = opts.to ?? steps.length
      const saved = savers(steps)
      const values: Record<string, string> = { ...opts.values }
      const relaunched = new Set<string>()
      const last = new Map<string, { screen?: string; text: string }>()
      const flowRunId = store.addFlowRun(runId, { name, hash: flow.hash })
      flowRunNow = flowRunId
      const records: StepRecord[] = []
      flowNow = { name, result: 'interrupted', steps: records }
      // Each step is written when it ends, so a flow cut off keeps its steps.
      const keep = (record: StepRecord) => {
        store.addStep(flowRunId, record)
        if (stepNow?.record === record) stepNow = undefined
        records.push(record)
        opts.onStep?.(record)
      }
      let failed = false
      log(`flow ${name}: ${steps.length} steps on ${platform}`)
      for (const note of shortcuts.take()) log(note)
      // Only the flow that is run sets them, at its app's relaunch: the next flow starts from the
      // provider's default again (spec 6.4).
      const permissions = flow.permissions
      if (permissions)
        log(
          `flow ${name}: permissions ${Object.entries(permissions)
            .map(([k, v]) => `${k} ${v}`)
            .join(', ')}`,
        )
      // The same for its system text size; the provider's line says what each phone got.
      const fontScale = flow.fontScale
      if (fontScale !== undefined) log(`flow ${name}: fontScale ${fontScale}`)
      const start =
        permissions || fontScale !== undefined
          ? {
              ...(permissions ? { permissions } : {}),
              ...(fontScale === undefined ? {} : { fontScale }),
            }
          : undefined

      for (const step of steps) {
        if (step.index > to) break
        const target = config.targets[step.on]
        if (!target) throw new Error(`The target \`${step.on}\` is not in the config.`)
        const capture = step.index >= from
        const record: StepRecord = {
          flow: step.flow,
          index: step.index,
          target: target.name,
          platform:
            target.kind === 'backend' ? 'backend' : target.kind === 'app' ? platform : 'web',
          result: 'not-run',
          ms: 0,
        }
        if (step.screen !== undefined) record.screen = step.screen
        if (step.replaces?.length) record.replaces = step.replaces
        if (step.note !== undefined) record.note = step.note
        // Marked before it runs: a `capture: false` step after a failure stays "not captured".
        if (step.capture === false) record.captured = false
        stepNow = { record, keep }
        if (failed) {
          if (capture) keep(record)
          continue
        }

        const started = Date.now()
        // The provider's `caveat` (a tap it could not check first) goes with any failure of the step.
        let caveat: string | undefined
        const fail = (error: string) => {
          record.result = 'failed'
          record.error = hide(caveat === undefined ? error : `${error} ${caveat}`)
          failed = true
        }
        let filled: ResolvedStep | undefined
        try {
          filled = fillStep(step, values, saved)
        } catch (e) {
          if (!(e instanceof ValueError)) throw e
          fail(e.message)
        }

        if (filled && target.kind === 'backend') {
          // What the step asked, its values filled and its secrets hidden: a backend step has no screen, so this is
          // what the viewer shows for it.
          record.url = hide(
            filled.call ? `${filled.call.method} ${filled.call.path}` : `run: ${filled.run ?? ''}`,
          )
          const r = await runBackend(filled, target, config.dir)
          if (!r.ok) fail(r.error ?? 'The backend step failed.')
          for (const [key, src] of Object.entries(filled.save ?? {})) {
            if (record.result === 'failed' || !('json' in src)) continue
            const v = asValue(atPath(r.json, src.json))
            if (v === undefined || v === '')
              fail(`The value \`${key}\` is empty: the answer has nothing at \`${src.json}\`.`)
            else values[key] = v
          }
        } else if (filled) {
          const open = await sessionFor(target)
          const session = open.session
          if (!session) fail(open.error ?? 'The session did not start.')
          else {
            let r: StepResult
            try {
              if (!relaunched.has(target.name)) {
                relaunched.add(target.name)
                last.delete(target.name)
                // Only a flow with no start of its own: a permission answered or a text size set by the flow
                // before stays with the process, so a different start needs the relaunch.
                const before = lastStart.get(target.name)
                const reset =
                  target.kind === 'app' &&
                  speed.start === 'reset' &&
                  start === undefined &&
                  before?.start === '' &&
                  before.ok
                lastStart.set(target.name, { start: start ? JSON.stringify(start) : '', ok: false })
                await session.relaunch(
                  target.kind !== 'app' ? undefined : reset ? { reset: true } : start,
                )
                open.ran.push([])
              }
              // The replay file never sees a secret: the step as it ran, its secrets hidden.
              open.ran.at(-1)?.push(maskDeep(filled, secrets))
              r = await session.step(filled, {})
              caveat = r.caveat
            } catch (e) {
              r = { ok: false, error: message(e), ms: Date.now() - started }
            }
            if (r.url && step.capture !== false) record.url = hide(r.url)
            if (!r.ok) {
              fail(r.error ?? 'The step failed.')
              if (r.log?.length) log(`last log lines:\n  ${r.log.join('\n  ')}`)
            }
            // A `capture: false` step has no screen: naming it from the address would list a screen
            // with no capture.
            if (
              record.screen === undefined &&
              target.kind === 'site' &&
              r.url &&
              target.url &&
              step.capture !== false
            )
              record.screen = siteScreen(hide(r.url), target.url)
            record.profile = session.profile
            // `capture: false` (spec 6.4): a system screen that shows a person's data. Nothing of
            // the screen is read after the step, not even on a failure: no arrival check, no
            // still-screen wait, no status, no deep-link guard, no `save:`. The next named step
            // keeps the baseline of the step before.
            const captured = filled.capture !== false
            if (!captured) {
              record.captured = false
              if (filled.save && record.result !== 'failed')
                fail(
                  'A step with `capture: false` reads nothing from the screen, so it saves no value.',
                )
              log(`${name} step ${step.index}: not captured (capture: false)`)
            }

            for (const [key, src] of Object.entries(captured ? (filled.save ?? {}) : {})) {
              if (record.result === 'failed' || !('textOf' in src)) continue
              try {
                const v = await session.read(src.textOf)
                if (v === '')
                  fail(`The value \`${key}\` is empty: ${label(src.textOf)} has no text.`)
                else values[key] = v
              } catch (e) {
                fail(`The value \`${key}\` could not be read: ${message(e)}`)
              }
            }

            // Arrival check, then the capture. A screen that cannot be read or
            // saved fails the step: its landmarks were never checked, or it has no capture.
            let tree: ElementNode | undefined
            let reading = true
            if (captured)
              try {
                const before = last.get(target.name)
                if (record.result !== 'failed' && step.screen !== undefined) {
                  const mustChange = before?.screen !== undefined && before.screen !== step.screen
                  // The flow's own landmarks win; else those kept with the accepted capture.
                  let landmarks = filled.landmarks ?? []
                  let from: string | undefined
                  if (landmarks.length === 0) {
                    const a = store.accepted?.(target.name, step.screen, session.profile)
                    if (a?.landmarks?.length) {
                      landmarks = a.landmarks
                      from = `the capture accepted in run ${a.run ?? 'an earlier run'}`
                      const key = `${target.name}/${step.screen}/${session.profile}`
                      if (!told.has(key)) {
                        told.add(key)
                        log(
                          `landmarks of ${target.name}/${step.screen} from ${from}: ${landmarks.map(label).join(', ')}`,
                        )
                      }
                    }
                  }
                  tree = await arrival(
                    session,
                    landmarks,
                    mustChange ? before.text : undefined,
                    fail,
                    opts.arrivalMs ?? ARRIVAL_MS,
                    from,
                  )
                }
                tree ??= await session.tree()
                if (capture) {
                  tree = await settle(session, tree, opts.settleMs ?? SETTLE_MS, log, quick)
                  // The address once the screen is still: a tap's client-side navigation
                  // lands after the step returns. A site's screen name stays on the step's own URL.
                  if (session.url) record.url = hide(session.url())
                }
                // What the capture shows (spec 6.5): the first `statuses:` match, else ok.
                const shown = statusOf(tree, target.statuses)
                if (shown.status !== 'ok') {
                  record.status = shown.status
                  if (capture)
                    log(
                      `${name} step ${step.index}: ${shown.status} (${label(shown.by as Selector)})`,
                    )
                }
                // Only a step that names a screen is the baseline for the next arrival check:
                // after an unnamed step (an `only:` upload, say) the next named step must still change the screen.
                if (record.screen !== undefined)
                  last.set(target.name, { screen: record.screen, text: toText(tree) })
                reading = false
                if (capture) {
                  const png = await session.screenshot()
                  record.image =
                    store.keepImage && speed.captureSave === 'background'
                      ? store.keepImage(png)
                      : await store.putImage(png)
                  // Masks are kept in image pixels, scaled from the tree's units.
                  if (filled.mask?.length)
                    record.masks = maskRects(tree, imageSize(png)?.[0] ?? 0, filled.mask)
                  // A field's value is in the tree: a typed secret is stored hidden.
                  record.tree = store.put(
                    new TextEncoder().encode(`${hide(JSON.stringify(tree, null, 1))}\n`),
                    'json',
                  )
                  // Only right after a bare `open:`: a step's `do:` can leave state the
                  // reopen would lose, and its capture is not the page the probe opens. Only on an
                  // `ok` capture: a loading or error page is not turned into `not-found`.
                  if (
                    target.deepLinkGuard &&
                    filled.open !== undefined &&
                    !filled.do?.length &&
                    record.status === undefined &&
                    record.result !== 'failed'
                  )
                    await deepLinkGuard({
                      session,
                      step: filled,
                      open: filled.open,
                      target,
                      phone: record.platform === 'ios' || record.platform === 'android',
                      png,
                      masks: record.masks ?? [],
                      guarded,
                      log,
                      settleMs: opts.settleMs ?? SETTLE_MS,
                      quick,
                    }).then(
                      (notFound) => {
                        if (notFound) record.status = 'not-found'
                      },
                      (e: unknown) =>
                        fail(`The deep-link guard could not open the page again: ${message(e)}`),
                    )
                }
                // `expect: [{ status: … }]`: the step fails when the capture shows another status.
                const wanted = filled.expect?.find((e) => 'status' in e)
                const shows: CaptureStatus = record.status ?? 'ok'
                if (
                  wanted &&
                  'status' in wanted &&
                  wanted.status !== shows &&
                  record.result !== 'failed'
                )
                  fail(
                    `The screen shows \`${shows}\`${shown.by ? ` (${label(shown.by)} is on it)` : ''}, and the step expects \`${wanted.status}\`.`,
                  )
              } catch (e) {
                log(`capture after step ${step.index} failed: ${message(e)}`)
                if (record.result !== 'failed')
                  fail(
                    reading
                      ? `The screen could not be read to check it: ${message(e)}`
                      : `The screenshot or element tree could not be saved: ${message(e)}`,
                  )
              }
          }
        }

        // A step cut off by a signal is not a result: it is left out.
        check()
        record.ms = Date.now() - started
        if (record.result !== 'failed') record.result = 'ok'
        // A step before --from is not captured, but its failure must be seen.
        if (capture || record.result === 'failed') {
          keep(record)
          log(
            `${record.result === 'ok' ? '✓' : '✗'} ${step.index} ${target.name}${record.screen ? `/${record.screen}` : ''} ${record.ms} ms${record.error ? ` ${record.error}` : ''}`,
          )
        }
        stepNow = undefined
      }

      const flowResult: 'ok' | 'failed' = failed ? 'failed' : 'ok'
      // The next flow may reset in place only the apps this one started and passed with, and not after a flow
      // (or one it uses) that changes what the system keeps for the app (`after: relaunch`).
      const leavesSystem =
        relaunchAfter(flows, name) ||
        [...new Set(steps.map((s) => s.flow))].some((f) => flows.get(f)?.after === 'relaunch')
      for (const name of relaunched) {
        const s = lastStart.get(name)
        if (s) s.ok = !failed && !leavesSystem
      }
      check()
      store.finishFlowRun(flowRunId, flowResult)
      flowRunNow = undefined
      flowNow = undefined
      result.flows.push({ name, result: flowResult, steps: records })
      if (failed) result.result = 'failed'
    }
  } catch (e) {
    if (!(e instanceof Interrupted) && !result.signal) {
      // An error that is no step's own failure (a store write, a full disk): the run did not
      // pass, and the error is kept on the step and flow it cut off.
      if (!created) thrown = e
      else stopped(message(e))
    }
  } finally {
    await end(result.signal ? STOP_MS : undefined)
    process.off('SIGINT', onInt)
    process.off('SIGTERM', onTerm)
    if (created && !result.signal)
      try {
        store.finishRun(runId, result.result, new Date().toISOString())
      } catch (e) {
        // With no result the run reads interrupted once this process is gone.
        log(`the run's result was not recorded: ${message(e)}`)
        thrown ??= e
      }
  }
  if (thrown !== undefined) throw thrown
  if ((result.signal || result.error) && flowNow) result.flows.push(flowNow)
  return result
}

/**
 * Waits up to `waitMs` (5 s) for the screen to change (when `previous` is given) and for every landmark.
 * Fails the step when either never happens. Returns the last tree.
 */
async function arrival(
  session: Session,
  landmarks: Selector[],
  previous: string | undefined,
  fail: (error: string) => void,
  waitMs: number,
  /** Where the landmarks came from, when not from the flow file. */
  from?: string,
): Promise<ElementNode> {
  const until = Date.now() + waitMs
  for (;;) {
    const tree = await session.tree()
    const changed =
      previous === undefined || toText(tree) !== previous || (await session.scrolled?.()) === true
    const missing = landmarks.find((l) => !findBy(tree, l))
    if (changed && missing === undefined) return tree
    if (Date.now() > until) {
      // From inside the app a system question over it is not seen: when a landmark is missing, the device looks
      // once, and it counts only with all of them; a screen read another way differs in text, so it proves no change.
      if (session.deviceTree && missing !== undefined) {
        const seen = await session.deviceTree()
        if (landmarks.every((l) => findBy(seen, l))) return seen
      }
      if (!changed)
        fail('The screen did not change after this step; a tap may have landed on something else.')
      else if (missing !== undefined)
        fail(
          `Landed on the wrong screen: ${label(missing)} is missing${from ? ` (a landmark from ${from})` : ''}.`,
        )
      return tree
    }
    await new Promise((r) => setTimeout(r, 250))
  }
}

/**
 * The screen once it stands still. The arrival check passes as soon as the landmarks are there,
 * and on a phone that can be in the middle of a transition: the screen before it, and its
 * keyboard, still sliding out, so a capture shows both. The tree is read again until two reads
 * in a row are the same, bounds included. A screen that never stands still (a clock, a spinner)
 * is kept as it is when the time is up, and the log says so. `quick` (speed spec 3.4): the pause
 * between two reads is only what a read does not already take. Two reads count as the same screen
 * only when they are SETTLE_POLL_MS apart: on a phone a read takes longer than that, so no pause is
 * added; a web page's read takes milliseconds, and two reads back to back called a list still
 * loading "still" (the capture then showed the list and its tree did not).
 */
async function settle(
  session: Session,
  first: ElementNode,
  waitMs: number,
  log: (line: string) => void,
  quick = false,
): Promise<ElementNode> {
  // The session's own read already waited for a still screen.
  if (session.stillTree) return first
  const until = Date.now() + waitMs
  let tree = first
  let shape = JSON.stringify(tree)
  for (;;) {
    const pause = quick ? SETTLE_POLL_MS - (readMs.get(session) ?? 0) : SETTLE_POLL_MS
    if (pause > 0) await new Promise((r) => setTimeout(r, pause))
    const started = Date.now()
    const next = await session.tree()
    readMs.set(session, Date.now() - started)
    const nextShape = JSON.stringify(next)
    if (nextShape === shape) return next
    tree = next
    shape = nextShape
    if (Date.now() > until) {
      log(`the screen was still moving after ${waitMs} ms; captured as it was`)
      return tree
    }
  }
}

/**
 * The deep-link guard (spec 6.4): once per run per route, opens the step's route with an id that
 * cannot exist, captures it, and opens the real one again. True when the two pictures differ by
 * nothing the pixel diff counts (masks left out): the real page is then a "not found" page.
 * Throws when the real page cannot be opened again, since the flow would go on elsewhere.
 */
async function deepLinkGuard(g: {
  session: Session
  step: ResolvedStep
  open: string
  target: TargetConfig
  phone: boolean
  png: Uint8Array
  masks: [number, number, number, number][]
  guarded: Set<string>
  log: (line: string) => void
  settleMs: number
  quick: boolean
}): Promise<boolean> {
  const probe = impossiblePath(g.open)
  if (!probe) return false
  const key = `${g.target.name}|${probe.route}`
  if (g.guarded.has(key)) return false
  g.guarded.add(key)
  if (g.phone && g.target.kind === 'app' && !g.target.scheme) {
    g.log(`deep-link guard: ${g.target.name} ${probe.route} skipped, the target has no \`scheme\``)
    return false
  }
  const only = (open: string): ResolvedStep => ({
    on: g.step.on,
    flow: g.step.flow,
    index: g.step.index,
    at: g.step.at,
    open,
  })
  const tried = await g.session.step(only(probe.path), {})
  let same = false
  if (tried.ok) {
    await settle(g.session, await g.session.tree(), g.settleMs, () => {}, g.quick)
    const d = await diffImages(g.png, await g.session.screenshot(), { masks: g.masks })
    same = d.changed.length === 0 && d.moved.length === 0 && !d.sizeChanged
  } else g.log(`deep-link guard: ${probe.path} did not open: ${tried.error ?? 'no reason given'}`)
  const back = await g.session.step(only(g.open), {})
  if (!back.ok) throw new Error(back.error ?? `${g.open} did not open`)
  await settle(g.session, await g.session.tree(), g.settleMs, () => {}, g.quick)
  g.log(
    same
      ? `deep-link guard: ${g.target.name} ${probe.route} with an id that cannot exist (${probe.path}) looks the same; step ${g.step.index} is marked not-found`
      : `deep-link guard: ${g.target.name} ${probe.route} differs with an id that cannot exist`,
  )
  return same
}

function label(selector: Selector): string {
  if (typeof selector === 'string') return `"${selector}"`
  if ('contains' in selector) return `a text with "${selector.contains}"`
  return 'id' in selector ? `\`${selector.id}\`` : `"${selector.text}"`
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
