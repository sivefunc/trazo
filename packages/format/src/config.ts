import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { checkYaml } from './check.ts'
import type { Config, Diagnostic, Platform, ServerConfig, TargetConfig } from './types.ts'

export class ConfigError extends Error {
  diagnostics: Diagnostic[]
  constructor(diagnostics: Diagnostic[]) {
    super(diagnostics.map((d) => `${d.file}:${d.line}:${d.col} ${d.message}`).join('\n'))
    this.name = 'ConfigError'
    this.diagnostics = diagnostics
  }
}

interface RawConfig {
  flows?: string
  store?: string
  targets: Record<string, Omit<TargetConfig, 'name'>>
  providers?: Partial<Record<Platform, string>>
  repos?: Record<string, string>
  servers?: ServerConfig[]
}

/** Reads `flows.config.yaml` and fills the defaults. Throws a ConfigError with diagnostics. */
export function loadConfig(file: string): Config {
  const path = resolve(file)
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    throw new ConfigError([
      {
        file: path,
        line: 1,
        col: 1,
        severity: 'error',
        code: 'read',
        message: 'The config file cannot be read.',
      },
    ])
  }
  const { data, diagnostics } = checkYaml(text, path, 'config')
  if (diagnostics.length > 0) throw new ConfigError(diagnostics)
  const raw = data as RawConfig
  const targets: Record<string, TargetConfig> = {}
  for (const [name, t] of Object.entries(raw.targets)) targets[name] = { name, ...t }
  const config: Config = {
    file: path,
    dir: dirname(path),
    flows: raw.flows ?? 'flows',
    store: raw.store ?? '.trazo',
    targets,
    providers: { ios: 'maestro', android: 'maestro', web: 'playwright', ...raw.providers },
    repos: raw.repos ?? {},
  }
  if (raw.servers) config.servers = raw.servers
  return config
}
