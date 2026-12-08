// One run: flows in order on one platform, one session per app or site target kept for the whole
// run, and a screenshot and element tree after every step.

import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { maskRects } from '@trazo/diff/masks'
import {
  type Config,
  loadFlows,
  type Platform,
  type ResolvedStep,
  resolve,
  type Selector,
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
import { startServers } from './servers.ts'
import { asValue, atPath, fillStep, savers, ValueError } from './values.ts'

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
  url?: string
  image?: string
  tree?: string
  masks?: [x: number, y: number, w: number, h: number][] // image pixels, from the step's `mask:`
  replaces?: string[]
}

export interface FlowResult {
  name: string
  result: 'ok' | 'failed'
  steps: StepRecord[]
}

export interface RunResult {
  runId: string
  runDir: string
  result: 'ok' | 'failed'
  flows: FlowResult[]
  replay: string[] // files in the run folder
}

/** What the runner needs from the store. `@trazo/store` implements it. */
export interface StoreWriter {
  dir: string
  put(bytes: Uint8Array, ext: string): string // the object's hash
  createRun(run: { id: string; started: string; machine: string; platform: Platform }): void
  addCommit(runId: string, commit: Commit): void
  addFlowRun(runId: string, flow: { name: string; hash: string }): number
  addStep(flowRunId: number, step: StepRecord): void
  finishFlowRun(flowRunId: number, result: 'ok' | 'failed'): void
  finishRun(runId: string, result: 'ok' | 'failed', finished: string): void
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
}

const ARRIVAL_MS = 5000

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
  const runId = newRunId()
  const runDir = join(resolvePath(config.dir, config.store), 'runs', runId)
  mkdirSync(runDir, { recursive: true })
  const logFile = join(runDir, 'run.log')
  const log = (line: string) => {
    appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`)
    opts.log?.(line)
  }

  const { flows } = loadFlows(config)
  for (const name of opts.flows)
    if (!flows.has(name)) throw new Error(`There is no flow named \`${name}\`.`)
  if ((opts.from !== undefined || opts.to !== undefined) && opts.flows.length !== 1)
    throw new Error('`--from` and `--to` work on one flow at a time.')

  const servers = await startServers(
    (config.servers ?? []).filter((s) => !s.platforms || s.platforms.includes(platform)),
    config.dir,
    runDir,
    log,
  )
  const sessions = new Map<string, Open>()
  const result: RunResult = { runId, runDir, result: 'ok', flows: [], replay: [] }
  try {
    store.createRun({
      id: runId,
      started: new Date().toISOString(),
      machine: hostname(),
      platform,
    })
    for (const c of await commits(config.repos, config.dir, log)) store.addCommit(runId, c)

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
        const startOpts = { runDir, log, configDir: config.dir }
        open.session = await provider.start(
          target,
          on,
          opts.device === undefined ? startOpts : { ...startOpts, device: opts.device },
        )
        log(`session ${target.name}: ${open.session.profile}`)
      } catch (e) {
        open.error = `The ${providerName} session for \`${target.name}\` did not start: ${message(e)}`
      }
      return open
    }

    for (const name of opts.flows) {
      const flow = flows.get(name)
      if (!flow) continue
      const steps = resolve(name, flows, platform)
      const from = opts.from ?? 1
      const to = opts.to ?? steps.length
      const saved = savers(steps)
      const values: Record<string, string> = {}
      const relaunched = new Set<string>()
      const last = new Map<string, { screen?: string; text: string }>()
      const flowRunId = store.addFlowRun(runId, { name, hash: flow.hash })
      const records: StepRecord[] = []
      let failed = false
      log(`flow ${name}: ${steps.length} steps on ${platform}`)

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
        if (failed) {
          if (capture) {
            records.push(record)
            opts.onStep?.(record)
          }
          continue
        }

        const started = Date.now()
        const fail = (error: string) => {
          record.result = 'failed'
          record.error = error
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
                await session.relaunch()
                open.ran.push([])
              }
              open.ran.at(-1)?.push(filled)
              r = await session.step(filled, {})
            } catch (e) {
              r = { ok: false, error: message(e), ms: Date.now() - started }
            }
            if (r.url) record.url = r.url
            if (!r.ok) {
              fail(r.error ?? 'The step failed.')
              if (r.log?.length) log(`last log lines:\n  ${r.log.join('\n  ')}`)
            }
            if (record.screen === undefined && target.kind === 'site' && r.url && target.url)
              record.screen = siteScreen(r.url, target.url)
            record.profile = session.profile

            for (const [key, src] of Object.entries(filled.save ?? {})) {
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

            // Arrival check, then the capture.
            let tree: ElementNode | undefined
            try {
              const before = last.get(target.name)
              if (record.result !== 'failed' && step.screen !== undefined) {
                const mustChange = before?.screen !== undefined && before.screen !== step.screen
                tree = await arrival(
                  session,
                  filled.landmarks ?? [],
                  mustChange ? before.text : undefined,
                  fail,
                )
              }
              tree ??= await session.tree()
              // Only a step that names a screen is the baseline for the next arrival check:
              // after an unnamed step (an `only:` upload, say) the next named step must still change the screen.
              if (record.screen !== undefined)
                last.set(target.name, { screen: record.screen, text: toText(tree) })
              if (capture) {
                const png = await session.screenshot()
                record.image = store.put(png, 'png')
                // Masks are kept in image pixels, scaled from the tree's units.
                const width = pngWidth(png)
                if (filled.mask?.length && width !== undefined)
                  record.masks = maskRects(tree, width, filled.mask)
                record.tree = store.put(
                  new TextEncoder().encode(`${JSON.stringify(tree, null, 1)}\n`),
                  'json',
                )
              }
            } catch (e) {
              log(`capture after step ${step.index} failed: ${message(e)}`)
            }
          }
        }

        record.ms = Date.now() - started
        if (record.result !== 'failed') record.result = 'ok'
        // A step before --from is not captured, but its failure must be seen.
        if (capture || record.result === 'failed') {
          records.push(record)
          opts.onStep?.(record)
          log(
            `${record.result === 'ok' ? '✓' : '✗'} ${step.index} ${target.name}${record.screen ? `/${record.screen}` : ''} ${record.ms} ms${record.error ? ` ${record.error}` : ''}`,
          )
        }
      }

      const flowResult: 'ok' | 'failed' = failed ? 'failed' : 'ok'
      for (const r of records) store.addStep(flowRunId, r)
      store.finishFlowRun(flowRunId, flowResult)
      result.flows.push({ name, result: flowResult, steps: records })
      if (failed) result.result = 'failed'
    }
  } finally {
    for (const [name, open] of sessions) {
      if (!open.session) continue
      try {
        const file = open.session.replay(open.ran)
        if (file) {
          writeFileSync(join(runDir, file.file), file.content)
          result.replay.push(join(runDir, file.file))
        }
      } catch (e) {
        log(`replay for ${name} not written: ${message(e)}`)
      }
      await open.session.stop().catch((e: unknown) => log(`stop ${name}: ${message(e)}`))
    }
    await servers.stop()
    store.finishRun(runId, result.result, new Date().toISOString())
  }
  return result
}

/**
 * Waits up to 5 s for the screen to change (when `previous` is given) and for every landmark.
 * Fails the step when either never happens. Returns the last tree.
 */
async function arrival(
  session: Session,
  landmarks: Selector[],
  previous: string | undefined,
  fail: (error: string) => void,
): Promise<ElementNode> {
  const until = Date.now() + ARRIVAL_MS
  for (;;) {
    const tree = await session.tree()
    const changed = previous === undefined || toText(tree) !== previous
    const missing = landmarks.find((l) => !findBy(tree, l))
    if (changed && missing === undefined) return tree
    if (Date.now() > until) {
      if (!changed)
        fail('The screen did not change after this step; a tap may have landed on something else.')
      else if (missing !== undefined)
        fail(`Landed on the wrong screen: ${label(missing)} is missing.`)
      return tree
    }
    await new Promise((r) => setTimeout(r, 250))
  }
}

/** The width in a PNG's header, or undefined when the bytes are not a PNG. */
function pngWidth(png: Uint8Array): number | undefined {
  if (png.length < 24 || png[0] !== 0x89 || png[1] !== 0x50) return undefined
  return new DataView(png.buffer, png.byteOffset, png.length).getUint32(16)
}

function label(selector: Selector): string {
  if (typeof selector === 'string') return `"${selector}"`
  return 'id' in selector ? `\`${selector.id}\`` : `"${selector.text}"`
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
