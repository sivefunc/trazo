// `trazo run <flow…> --platform ios|android|web [--device id] [--from N] [--to N]`.

import { resolve } from 'node:path'
import { type Platform, resolve as resolveFlow } from '@trazo/format'
import { run } from '@trazo/runner'
import { openStore } from '@trazo/store'
import { diagnosticLine, EXIT, printJson, stepLine, UsageError } from './output.ts'
import { check, findConfig } from './validate.ts'

const platforms: Platform[] = ['ios', 'android', 'web']

export interface RunArgs {
  flows: string[]
  platform?: string
  device?: string
  from?: string
  to?: string
  config?: string
  flowsDir?: string // another flows folder (`--flows <dir>`)
  viewport?: string // WxH, for app targets on web
  json: boolean
  cwd: string
}

function step(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`--${name} takes a step number from 1.`)
  return n
}

export async function runCommand(args: RunArgs): Promise<number> {
  if (args.flows.length === 0) throw new UsageError('Name at least one flow to run.')
  const platform = args.platform as Platform | undefined
  if (platform === undefined || !platforms.includes(platform))
    throw new UsageError('Pass --platform ios, android or web.')
  if (platform !== 'web' && args.device === undefined)
    throw new UsageError(
      `Pass --device with a ${platform === 'ios' ? 'simulator udid' : 'emulator serial'}; trazo never picks a device.`,
    )
  const from = step(args.from, 'from')
  const to = step(args.to, 'to')
  if ((from !== undefined || to !== undefined) && args.flows.length !== 1)
    throw new UsageError('--from and --to work on one flow at a time.')
  if (from !== undefined && to !== undefined && from > to)
    throw new UsageError('--from must not be after --to.')

  let viewport: { width: number; height: number } | undefined
  if (args.viewport !== undefined) {
    const m = /^(\d+)x(\d+)$/.exec(args.viewport)
    if (!m || Number(m[1]) < 1 || Number(m[2]) < 1)
      throw new UsageError('--viewport takes WIDTHxHEIGHT in CSS pixels, for example 1280x800.')
    if (platform !== 'web')
      throw new UsageError('--viewport is for web runs: it sets the app web build size.')
    viewport = { width: Number(m[1]), height: Number(m[2]) }
  }

  const checked = await check(
    findConfig(args.config, args.cwd),
    args.flowsDir === undefined ? { cwd: args.cwd } : { flows: args.flowsDir, cwd: args.cwd },
  )
  const errors = checked.diagnostics.filter((d) => d.severity === 'error')
  if (!('config' in checked) || errors.length > 0) {
    if (args.json) printJson({ ok: false, diagnostics: errors })
    else {
      for (const d of errors) console.error(diagnosticLine(d, args.cwd))
      console.error('The flows are not valid; fix the errors above, then run again.')
    }
    return EXIT.invalid
  }
  const unknown = args.flows.filter((f) => !checked.flows.has(f))
  if (unknown.length > 0)
    throw new UsageError(
      `There is no flow named ${unknown.map((f) => `\`${f}\``).join(', ')}; \`trazo validate\` lists the flows folder's problems.`,
    )

  // A slice past the end of the flow would run everything and capture nothing.
  if (from !== undefined || to !== undefined) {
    const name = args.flows[0] ?? ''
    const count = resolveFlow(name, checked.flows, platform).length
    for (const [flag, n] of [
      ['from', from],
      ['to', to],
    ] as const)
      if (n !== undefined && n > count)
        throw new UsageError(
          `The flow \`${name}\` has ${count} steps on ${platform}; --${flag} ${n} is past its end.`,
        )
  }

  const { config } = checked
  // The app's web build at another size: its profile becomes `web-<width>`.
  if (viewport)
    for (const t of Object.values(config.targets)) if (t.kind === 'app') t.viewport = viewport
  const store = openStore(resolve(config.dir, config.store))
  try {
    const result = await run({
      config,
      flows: args.flows,
      platform,
      ...(args.device === undefined ? {} : { device: args.device }),
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
      providers: checked.providers,
      store,
      // Progress on stderr: servers and sessions. The run log in the run folder has everything.
      log: (line) => {
        if (!args.json && /^(server|session) /.test(line)) console.error(line)
      },
      onStep: (s) => {
        if (!args.json) console.log(stepLine(s))
      },
    })
    if (args.json) {
      printJson({
        ...result,
        flows: result.flows.map((f) => ({
          ...f,
          steps: f.steps.map((s) => ({
            ...s,
            ...(s.image ? { image: store.path(s.image, 'png') } : {}),
            ...(s.tree ? { tree: store.path(s.tree, 'json') } : {}),
          })),
        })),
      })
    } else {
      for (const f of result.flows)
        console.log(`${f.result === 'ok' ? '✓' : '✗'} flow ${f.name}: ${f.result}`)
      console.log(
        `Run ${result.runId}: ${result.result}${result.signal ? ` (${result.signal}); the steps done so far are kept` : ''}${result.error ? `; it stopped early: ${result.error}` : ''}.`,
      )
      console.log(`Run folder: ${result.runDir}`)
    }
    // 128 + the signal's number, as a shell reports a process a signal stopped.
    if (result.signal) return result.signal === 'SIGINT' ? 130 : 143
    return result.result === 'ok' ? EXIT.ok : EXIT.failed
  } finally {
    store.close()
  }
}
