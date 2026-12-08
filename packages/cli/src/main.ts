#!/usr/bin/env node
// The `trazo` command. Exit codes: 0 ok, 1 a flow failed, 2 invalid input (spec 6.10).

import { parseArgs } from 'node:util'
import { EXIT, printJson, UsageError } from './output.ts'
import { runCommand } from './run.ts'
import { validateCommand } from './validate.ts'

const usage = `Usage:
  trazo validate [files…] [--config path] [--json]
  trazo run <flow…> --platform ios|android|web [--device id] [--from N] [--to N] [--config path] [--json]`

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv
  // A package script starts in the repo root. npm passes the folder it was typed in as INIT_CWD;
  // Bun does not, so `bun run trazo` from the root needs --config.
  const cwd = process.env.INIT_CWD ?? process.cwd()
  const json = rest.includes('--json')
  try {
    if (command === 'validate') {
      const { values, positionals } = parseArgs({
        args: rest,
        allowPositionals: true,
        options: { config: { type: 'string' }, json: { type: 'boolean', default: false } },
      })
      return await validateCommand(positionals, {
        ...(values.config === undefined ? {} : { config: values.config }),
        json: values.json,
        cwd,
      })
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
          config: { type: 'string' },
          json: { type: 'boolean', default: false },
        },
      })
      const { platform, device, from, to, config } = values
      return await runCommand({
        flows: positionals,
        ...(platform === undefined ? {} : { platform }),
        ...(device === undefined ? {} : { device }),
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
        ...(config === undefined ? {} : { config }),
        json: values.json,
        cwd,
      })
    }
    throw new UsageError(
      command === undefined || command === '--help' || command === 'help'
        ? usage
        : `Unknown command \`${command}\`.\n${usage}`,
    )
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
