#!/usr/bin/env node
// The `trazo` command. Exit codes: 0 ok, 1 the thing asked about failed (or has a bug label),
// 2 invalid input (spec 6.10). There is no accept command: only a person accepts (spec 6.8).

import { parseArgs } from 'node:util'
import { diffCommand } from './diff.ts'
import pkg from '../package.json' with { type: 'json' }
import { historyCommand } from './history.ts'
import { initCommand } from './init.ts'
import { labelCommand } from './label.ts'
import { EXIT, printJson, UsageError } from './output.ts'
import { publishCommand } from './publish.ts'
import { runCommand } from './run.ts'
import { runsCommand } from './runs.ts'
import { screensCommand } from './screens.ts'
import { serveCommand } from './serve.ts'
import { shotCommand } from './shot.ts'
import { validateCommand } from './validate.ts'
import { whyCommand } from './why.ts'

const usage = `Usage:
  trazo init
  trazo validate [files…] [--flows dir] [--config path] [--json]
  trazo run <flow…> --platform ios|android|web [--device id] [--from N] [--to N] [--flows dir] [--viewport WxH] [--speed profile] [--env name] [--config path] [--json]
  trazo runs [--platform p] [--limit n] [--env name] [--config path] [--json]
  trazo screens [--target t] [--profile p] [--env name] [--config path] [--json]
  trazo diff <runA> <runB> [--flow f] [--screen target/name] [--profile p] [--env name] [--config path] [--json]
  trazo history <target/screen> [--profile p] [--env name] [--config path] [--json]
  trazo why <target/screen> [--profile p] [--env name] [--config path] [--json]
  trazo label <target/screen> intended|bug --reason "…" --runs <runA> <runB> [--by agent|person] [--profile p] [--env name] [--config path] [--json]
  trazo serve [--port 4300] [--env name] [--config path]
  trazo publish --out <dir> [--since run|date-time] [--env name] [--config path] [--json]
  trazo shot <view> --out <file.png> [--width 1280] [--env name] [--config path] [--json]`

const common = {
  config: { type: 'string' },
  json: { type: 'boolean', default: false },
} as const

/** Every command but `validate` (which checks every environment) works on one environment. */
const withEnv = { ...common, env: { type: 'string' } } as const

/** Only the options that were given, so optional fields stay absent. */
function given<T extends Record<string, unknown>>(
  values: T,
): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>
  }
}

/** `--runs <a> <b>` takes two values, which parseArgs cannot; they are taken out first. */
function takeRuns(args: string[]): { rest: string[]; runs: string[] } {
  const i = args.indexOf('--runs')
  if (i === -1) return { rest: args, runs: [] }
  const runs = args.slice(i + 1, i + 3).filter((a) => !a.startsWith('--'))
  return { rest: [...args.slice(0, i), ...args.slice(i + 1 + runs.length)], runs }
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv
  // A package script starts in the repo root. npm passes the folder it was typed in as INIT_CWD;
  // Bun does not, so `bun run trazo` from the root needs --config.
  const cwd = process.env.INIT_CWD ?? process.cwd()
  const json = rest.includes('--json')
  if (argv.length === 0 || command === 'help' || argv.includes('--help') || argv.includes('-h')) {
    console.log(
      `trazo ${pkg.version}\n\n${usage}\n\nGuide: node_modules/${pkg.name}/docs/agents.md`,
    )
    return EXIT.ok
  }
  if (command === '--version' || command === '-v') {
    console.log(pkg.version)
    return EXIT.ok
  }
  try {
    if (command === 'init') {
      parseArgs({ args: rest, options: {} })
      return await initCommand(cwd)
    }
    if (command === 'validate') {
      const { values, positionals } = parseArgs({
        args: rest,
        allowPositionals: true,
        options: { ...common, flows: { type: 'string' } },
      })
      return await validateCommand(positionals, { ...given(values), json: values.json, cwd })
    }
    if (command === 'run') {
      const { values, positionals } = parseArgs({
        args: rest,
        allowPositionals: true,
        options: {
          platform: { type: 'string' },
          device: { type: 'string' },
          from: { type: 'string' },
          to: { type: 'string' },
          flows: { type: 'string' },
          viewport: { type: 'string' },
          speed: { type: 'string' },
          ...withEnv,
        },
      })
      const { flows: flowsDir, ...others } = given(values)
      return await runCommand({
        ...others,
        ...(flowsDir === undefined ? {} : { flowsDir }),
        flows: positionals,
        json: values.json,
        cwd,
      })
    }
    if (command === 'runs') {
      const { values } = parseArgs({
        args: rest,
        options: { platform: { type: 'string' }, limit: { type: 'string' }, ...withEnv },
      })
      return await runsCommand({ ...given(values), json: values.json, cwd })
    }
    if (command === 'screens') {
      const { values } = parseArgs({
        args: rest,
        options: { target: { type: 'string' }, profile: { type: 'string' }, ...withEnv },
      })
      return await screensCommand({ ...given(values), json: values.json, cwd })
    }
    if (command === 'diff') {
      const { values, positionals } = parseArgs({
        args: rest,
        allowPositionals: true,
        options: {
          flow: { type: 'string' },
          screen: { type: 'string' },
          profile: { type: 'string' },
          ...withEnv,
        },
      })
      return await diffCommand({ ...given(values), runs: positionals, json: values.json, cwd })
    }
    if (command === 'history' || command === 'why') {
      const { values, positionals } = parseArgs({
        args: rest,
        allowPositionals: true,
        options: { profile: { type: 'string' }, ...withEnv },
      })
      if (positionals.length !== 1)
        throw new UsageError(`Name one screen: \`trazo ${command} <target/screen>\`.`)
      const args = { ...given(values), screen: positionals[0] as string, json: values.json, cwd }
      return command === 'history' ? await historyCommand(args) : await whyCommand(args)
    }
    if (command === 'label') {
      const { rest: args, runs } = takeRuns(rest)
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          reason: { type: 'string' },
          by: { type: 'string' },
          profile: { type: 'string' },
          ...withEnv,
        },
      })
      if (positionals.length !== 2)
        throw new UsageError(
          'Usage: trazo label <target/screen> intended|bug --reason "…" --runs <runA> <runB>',
        )
      const [screen, verdict] = positionals as [string, string]
      return await labelCommand({ ...given(values), screen, verdict, runs, json: values.json, cwd })
    }
    if (command === 'serve') {
      const { values } = parseArgs({
        args: rest,
        options: { port: { type: 'string' }, config: { type: 'string' }, env: { type: 'string' } },
      })
      return await serveCommand({ ...given(values), cwd })
    }
    if (command === 'publish') {
      const { values } = parseArgs({
        args: rest,
        options: { out: { type: 'string' }, since: { type: 'string' }, ...withEnv },
      })
      return await publishCommand({ ...given(values), json: values.json, cwd })
    }
    if (command === 'shot') return await shotCommand(rest, cwd)
    if (command === 'accept')
      throw new UsageError(
        'There is no accept command: only a person accepts a change, from the local viewer. Agents label it: `trazo label`.',
      )
    throw new UsageError(`Unknown command \`${command}\`.\n${usage}`)
  } catch (e) {
    // parseArgs throws TypeErrors with a code for unknown or malformed options.
    const invalid =
      e instanceof UsageError ||
      (e instanceof TypeError && 'code' in e && String(e.code).startsWith('ERR_PARSE_ARGS'))
    const message = e instanceof Error ? e.message : String(e)
    if (json) printJson({ ok: false, error: message })
    else console.error(message)
    return invalid ? EXIT.invalid : EXIT.failed
  }
}

process.exitCode = await main(process.argv.slice(2))
