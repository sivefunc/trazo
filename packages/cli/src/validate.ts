// `trazo validate [files…]`: schema, reference and capability errors, with file and line.

import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  type Config,
  ConfigError,
  type Diagnostic,
  type Flow,
  loadConfig,
  loadFlows,
  type Platform,
  type ProviderCaps,
  validate,
} from '@trazo/format'
import type { Provider } from '@trazo/provider-api'
import { maestroProvider } from '@trazo/provider-maestro'
import { playwrightProvider } from '@trazo/provider-playwright'
import { diagnosticLine, EXIT, printJson, UsageError } from './output.ts'

export const CONFIG_FILE = 'flows.config.yaml'

/** `--config`, else the first flows.config.yaml in this folder or above. */
export function findConfig(given: string | undefined, cwd: string): string {
  if (given !== undefined) {
    const path = resolve(cwd, given)
    if (!existsSync(path)) throw new UsageError(`The config file ${given} does not exist.`)
    return path
  }
  let dir = cwd
  for (;;) {
    const path = join(dir, CONFIG_FILE)
    if (existsSync(path)) return path
    const up = dirname(dir)
    if (up === dir)
      throw new UsageError(`No ${CONFIG_FILE} in this folder or above; pass --config.`)
    dir = up
  }
}

const known: Record<string, () => Provider> = {
  maestro: maestroProvider,
  playwright: playwrightProvider,
}

/** The providers the config names, by name. Throws for a name no package provides. */
export function providersFor(config: Config): Record<string, Provider> {
  const out: Record<string, Provider> = {}
  for (const name of new Set([...Object.values(config.providers), 'playwright'])) {
    const make = known[name]
    if (!make)
      throw new UsageError(
        `The provider \`${name}\` named in the config is not one of: ${Object.keys(known).join(', ')}.`,
      )
    out[name] = make()
  }
  return out
}

export interface Checked {
  config: Config
  flows: Map<string, Flow>
  files: string[]
  diagnostics: Diagnostic[]
  providers: Record<string, Provider>
}

/**
 * Loads and checks everything. A config error is returned as diagnostics, not thrown. `flows` is
 * another flows folder to use instead of the config's (`--flows <dir>`, absolute or from `cwd`).
 */
export async function check(
  configPath: string,
  over: { flows?: string; cwd?: string } = {},
): Promise<Checked | { diagnostics: Diagnostic[] }> {
  let config: Config
  try {
    config = loadConfig(configPath)
  } catch (e) {
    if (e instanceof ConfigError) return { diagnostics: e.diagnostics }
    throw e
  }
  if (over.flows !== undefined) config.flows = resolve(over.cwd ?? process.cwd(), over.flows)
  const providers = providersFor(config)
  const caps = {} as Record<Platform, ProviderCaps>
  for (const p of ['ios', 'android', 'web'] as const) {
    const provider = providers[config.providers[p]]
    if (provider) caps[p] = await provider.info()
  }
  const loaded = loadFlows(config)
  const diagnostics = [
    ...loaded.diagnostics,
    ...validate(config, loaded.flows, caps, loaded.broken),
  ]
  diagnostics.sort((a, b) =>
    a.file === b.file ? a.line - b.line || a.col - b.col : a.file < b.file ? -1 : 1,
  )
  return { config, flows: loaded.flows, files: loaded.files, diagnostics, providers }
}

export async function validateCommand(
  files: string[],
  opts: { config?: string; flows?: string; json: boolean; cwd: string },
): Promise<number> {
  const configPath = findConfig(opts.config, opts.cwd)
  const checked = await check(
    configPath,
    opts.flows === undefined ? { cwd: opts.cwd } : { flows: opts.flows, cwd: opts.cwd },
  )
  const only = new Set(files.map((f) => resolve(opts.cwd, f)))
  const diagnostics =
    only.size === 0
      ? checked.diagnostics
      : checked.diagnostics.filter((d) => only.has(d.file) || d.file === configPath)
  // A named file that was never read as a flow must not pass.
  const read = new Set('files' in checked ? checked.files : [])
  for (const file of only)
    if (!read.has(file))
      diagnostics.push({
        file,
        line: 1,
        col: 1,
        severity: 'error',
        code: 'not-a-flow',
        message: existsSync(file)
          ? 'This file is not a flow in the flows folder: flow files end in `.flow.yaml` under the folder the config names.'
          : 'This file does not exist.',
      })
  const errors = diagnostics.filter((d) => d.severity === 'error').length
  const flows = 'flows' in checked ? checked.flows.size : 0
  if (opts.json) {
    printJson({ ok: errors === 0, flows, diagnostics })
  } else {
    for (const d of diagnostics) console.log(diagnosticLine(d, opts.cwd))
    const warnings = diagnostics.length - errors
    console.log(
      `${flows} flow${flows === 1 ? '' : 's'}, ${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}.`,
    )
  }
  return errors === 0 ? EXIT.ok : EXIT.invalid
}
