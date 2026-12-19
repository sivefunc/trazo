import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { checkYaml, keyPosition, positionOf } from './check.ts'
import type {
  Config,
  Diagnostic,
  EnvironmentConfig,
  Platform,
  RedactRule,
  ServerConfig,
  SpeedProfile,
  TargetConfig,
  ValueSource,
  View,
} from './types.ts'

export class ConfigError extends Error {
  diagnostics: Diagnostic[]
  constructor(diagnostics: Diagnostic[]) {
    super(diagnostics.map((d) => `${d.file}:${d.line}:${d.col} ${d.message}`).join('\n'))
    this.name = 'ConfigError'
    this.diagnostics = diagnostics
  }
}

type RawEnvironment = Partial<Omit<EnvironmentConfig, 'name'>>

interface RawConfig {
  flows?: string
  store?: string
  targets: Record<string, Omit<TargetConfig, 'name'>>
  providers?: Partial<Record<Platform, string>>
  repos?: Record<string, string>
  servers?: ServerConfig[]
  environments?: Record<string, RawEnvironment>
  devices?: { physical?: 'allow' | 'refuse' }
  network?: { allow: string[] }
  redact?: RedactRule[]
  publishSince?: string
  publishUrl?: string
  startView?: View
  speed?: { default?: string; profiles?: Record<string, Partial<Omit<SpeedProfile, 'name'>>> }
}

/** The built-in profile: what Trazo does without a speed profile. It cannot be redefined. */
export const FULL: SpeedProfile = {
  name: 'full',
  shortcuts: 'never',
  animations: 'on',
  settle: 'normal',
  start: 'relaunch',
  drive: 'agent', // the helper drives when the app's test build has it; Maestro alone when it does not (spec 3.8)
  stillShots: 'changed',
  captureSave: 'background',
}

/**
 * The environment variables that change a profile's key for one run, whatever the profile says (speed spec 3.1):
 * a value outside the key's own throws.
 */
export const SPEED_ENV = {
  start: { name: 'TRAZO_START', values: ['relaunch', 'reset'] },
  drive: { name: 'TRAZO_DRIVE', values: ['maestro', 'agent'] },
  stillShots: { name: 'TRAZO_STILL_SHOTS', values: ['changed', 'always'] },
  captureSave: { name: 'TRAZO_CAPTURE_SAVE', values: ['background', 'inline'] },
} as const

/** The profile with the environment's overrides (`SPEED_ENV`). */
export function withSpeedEnv(
  profile: SpeedProfile,
  env: Record<string, string | undefined> = process.env,
): SpeedProfile {
  let out = profile
  for (const [key, { name, values }] of Object.entries(SPEED_ENV) as [
    keyof typeof SPEED_ENV,
    (typeof SPEED_ENV)[keyof typeof SPEED_ENV],
  ][]) {
    const v = env[name]
    if (v === undefined || v === '') continue
    if (!(values as readonly string[]).includes(v))
      throw new Error(
        `${name}=${v} is not a value of \`${key}\`; it takes ${values.map((x) => `\`${x}\``).join(' or ')}.`,
      )
    out = { ...out, [key]: v }
  }
  return out
}

/**
 * The profile a run uses: `name` (`--speed`), else the config's `speed.default`, else `full`. A
 * profile names only what it changes; the rest is as in `full`. Throws with a plain sentence on
 * an unknown name.
 */
export function speedProfile(config: Config, name?: string): SpeedProfile {
  const wanted = name ?? config.speed?.default ?? FULL.name
  if (wanted === FULL.name) return withSpeedEnv(FULL)
  const profile = config.speed?.profiles[wanted]
  if (!profile)
    throw new Error(
      `There is no speed profile named \`${wanted}\`; the config has ${[FULL.name, ...Object.keys(config.speed?.profiles ?? {})].map((p) => `\`${p}\``).join(', ')}.`,
    )
  return withSpeedEnv(profile)
}

/** `~/x` → the home folder's `x`; any other path as it is. */
export function expandHome(path: string): string {
  return path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
}

/**
 * Where an `upload`'s `file` is on this machine: relative to the config's folder, or outside the
 * repo, written absolute or from the home folder (`~/…`). A file too large to commit (a 50 MP
 * photo, a 300 MB PDF) is made in a cache folder, and the flow names it there.
 */
export function uploadPath(configDir: string, file: string): string {
  return resolve(configDir, expandHome(file))
}

/** Whether an `upload`'s `file` is written as a place outside the config's folder (absolute, `~/…`). */
export function outsideFile(file: string): boolean {
  return isAbsolute(file) || file === '~' || file.startsWith('~/')
}

/**
 * The error of an `upload` (or a `drop`, `verb`) whose file is not there when its step runs: the file as the step wrote it
 * (its values filled), and where that is. A file outside the repo also says how it comes to be.
 */
export function missingUpload(file: string, path: string, verb = 'upload'): string {
  const said = `The file \`${file}\` to ${verb} is not there${file === path ? '' : ` (${path})`}.`
  return outsideFile(file)
    ? `${said} A file kept outside the repo is made before the run: make it, or run what makes it in a backend step before this one (\`run:\`).`
    : said
}

/**
 * `${NAME}` and `${NAME:-default}` in a `repos:` folder, read as a shell reads them: a repo the
 * servers take from a variable (another checkout of it) records that checkout's commit. An unset
 * or empty variable takes the default, or nothing.
 */
export function expandVars(
  value: string,
  getenv: (key: string) => string | undefined = (k) => process.env[k],
): string {
  return value.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g,
    (_, name: string, fallback: string | undefined) => {
      const v = getenv(name)
      return v !== undefined && v !== '' ? v : (fallback ?? '')
    },
  )
}

/** A `network.allow` entry as a URL's hostname reads it: lower case, the port left out. */
export function hostOnly(entry: string): string {
  return entry.toLowerCase().replace(/:\d+$/, '')
}

/** A target's `build` paths: `~/` expanded, then made absolute from the config's folder. */
function builds(
  build: NonNullable<TargetConfig['build']>,
  dir: string,
): NonNullable<TargetConfig['build']> {
  const out: NonNullable<TargetConfig['build']> = {}
  if (build.ios !== undefined) out.ios = resolve(dir, expandHome(build.ios))
  if (build.android !== undefined) out.android = resolve(dir, expandHome(build.android))
  return out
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
  const { data, doc, lines, diagnostics } = checkYaml(text, path, 'config')
  if (diagnostics.length > 0) throw new ConfigError(diagnostics)
  const raw = data as RawConfig
  const dir = dirname(path)

  // What the schema cannot say: each one points at its key.
  const errors: Diagnostic[] = []
  const add = (at: (string | number)[], key: string | undefined, code: string, message: string) => {
    const pos =
      key === undefined ? positionOf(doc, lines, at) : keyPosition(doc, lines, at.map(String), key)
    errors.push({ file: path, ...pos, severity: 'error', code, message })
  }
  /** `build:`, `resetKeychain:`, `screens:`, `notificationLink:` and `resetLink:` are for app targets only. */
  const appOnly = (
    at: string[],
    name: string,
    t: Partial<TargetConfig>,
    kind: TargetConfig['kind'],
  ) => {
    const codes = {
      build: 'build-kind',
      resetKeychain: 'keychain-kind',
      screens: 'screens-kind',
      notificationLink: 'notification-link-kind',
      resetLink: 'reset-link-kind',
    } as const
    for (const key of Object.keys(codes) as (keyof typeof codes)[])
      if (t[key] !== undefined && kind !== 'app')
        add(
          at,
          key,
          codes[key],
          `\`${key}:\` is for app targets, and \`${name}\` is ${kind === 'site' ? 'a site' : 'a backend'}.`,
        )
  }
  for (const [name, t] of Object.entries(raw.targets)) appOnly(['targets', name], name, t, t.kind)
  const envs = Object.entries(raw.environments ?? {})
  // The reset link opens through the scheme, as `open:` does on a phone: checked on the target each run uses,
  // with its environment's changes when there are environments (a run always takes one then).
  const schemeless = new Set<string>()
  for (const [envName, e] of envs.length > 0 ? envs : [[undefined, undefined] as const])
    for (const [name, base] of Object.entries(raw.targets)) {
      const over = e?.targets?.[name]
      const t = { ...base, ...over }
      if (base.kind !== 'app' || t.resetLink === undefined || t.scheme !== undefined) continue
      const at =
        over?.resetLink !== undefined && envName !== undefined
          ? ['environments', envName, 'targets', name]
          : ['targets', name]
      if (schemeless.has(at.join('.'))) continue
      schemeless.add(at.join('.'))
      add(
        at,
        'resetLink',
        'reset-link-scheme',
        `The reset link opens the app through its \`scheme\`, and \`${name}\` has none${envName === undefined ? '' : ` in the environment \`${envName}\``}; add it.`,
      )
    }
  if (envs.length > 0) {
    const defaults = envs.filter(([, e]) => e.default === true)
    if (defaults.length === 0)
      add(
        [],
        'environments',
        'env-default',
        'One environment needs `default: true`: the one a run uses without `--env`.',
      )
    for (const [name] of defaults.slice(1))
      add(
        ['environments', name],
        'default',
        'env-default',
        `Only one environment can be the default; \`${defaults[0]?.[0]}\` already is.`,
      )
    const servers = new Set((raw.servers ?? []).map((s) => s.name))
    for (const [name, e] of envs) {
      if (e.default === true && e.protected === true)
        add(
          ['environments', name],
          'protected',
          'env-protected-default',
          `The environment \`${name}\` is protected, so it cannot be the default: a protected one runs only when \`--env\` names it.`,
        )
      if (e.allFlows === true && e.protected === true)
        add(
          ['environments', name],
          'allFlows',
          'env-protected-all-flows',
          `The environment \`${name}\` is protected, so it cannot take every flow: each flow that runs there lists it.`,
        )
      for (const [i, server] of (e.servers ?? []).entries())
        if (!servers.has(server))
          add(
            ['environments', name, 'servers', i],
            undefined,
            'env-server',
            `There is no server named \`${server}\` in \`servers:\`.`,
          )
      for (const [target, override] of Object.entries(e.targets ?? {})) {
        const t = raw.targets[target]
        if (!t)
          add(
            ['environments', name, 'targets'],
            target,
            'env-target',
            `There is no target named \`${target}\`; an environment changes targets, it cannot add one.`,
          )
        else appOnly(['environments', name, 'targets', target], target, override, t.kind)
      }
    }
  }
  /** A redact rule names a target there is, and its `text` is a regular expression that matches something. */
  const redactRules = (at: (string | number)[], rules: RedactRule[] | undefined) => {
    for (const [i, rule] of (rules ?? []).entries()) {
      if (!raw.targets[rule.target])
        add(
          [...at, i],
          'target',
          'redact-target',
          `There is no target named \`${rule.target}\` to redact.`,
        )
      let re: RegExp | undefined
      try {
        re = new RegExp(rule.text)
      } catch (e) {
        add(
          [...at, i],
          'text',
          'redact-text',
          `\`${rule.text}\` is not a regular expression: ${(e as Error).message}.`,
        )
      }
      if (re?.test(''))
        add(
          [...at, i],
          'text',
          'redact-text',
          `\`${rule.text}\` matches empty text; a redact rule's \`text\` must match at least one character.`,
        )
    }
  }
  redactRules(['redact'], raw.redact)
  for (const [name, e] of envs) redactRules(['environments', name, 'redact'], e.redact)
  const profiles = raw.speed?.profiles ?? {}
  if (FULL.name in profiles)
    add(
      ['speed', 'profiles'],
      FULL.name,
      'speed-full',
      '`full` is built in (shortcuts never, animations on, settle normal) and cannot be redefined; give the profile another name.',
    )
  const wanted = raw.speed?.default
  if (wanted !== undefined && wanted !== FULL.name && !(wanted in profiles))
    add(
      ['speed'],
      'default',
      'speed-default',
      `There is no speed profile named \`${wanted}\` in \`speed.profiles\`.`,
    )
  if (errors.length > 0) throw new ConfigError(errors)

  const targets: Record<string, TargetConfig> = {}
  for (const [name, t] of Object.entries(raw.targets)) {
    targets[name] = { name, ...t }
    if (t.build) targets[name].build = builds(t.build, dir)
    if (t.screens)
      targets[name].screens = { expoRouter: resolve(dir, expandHome(t.screens.expoRouter)) }
  }
  const repos: Record<string, string> = {}
  for (const [name, folder] of Object.entries(raw.repos ?? {}))
    repos[name] = expandHome(expandVars(folder))
  const config: Config = {
    file: path,
    dir,
    flows: raw.flows ?? 'flows',
    store: expandHome(raw.store ?? '.trazo'),
    targets,
    providers: { ios: 'maestro', android: 'maestro', web: 'playwright', ...raw.providers },
    repos,
  }
  if (raw.servers) config.servers = raw.servers
  if (raw.devices?.physical) config.devices = { physical: raw.devices.physical }
  if (raw.network) config.network = { allow: [...new Set(raw.network.allow.map(hostOnly))] }
  if (raw.redact) config.redact = raw.redact
  if (raw.publishSince !== undefined) config.publishSince = raw.publishSince
  if (raw.publishUrl !== undefined) config.publishUrl = raw.publishUrl
  if (raw.startView !== undefined) config.startView = raw.startView
  if (raw.speed)
    config.speed = {
      default: wanted ?? FULL.name,
      profiles: Object.fromEntries(
        Object.entries(profiles).map(([name, p]) => [name, { ...FULL, ...p, name }]),
      ),
    }
  if (envs.length > 0) {
    config.environments = {}
    for (const [name, e] of envs) {
      const env: EnvironmentConfig = {
        name,
        default: e.default ?? false,
        protected: e.protected ?? false,
        allFlows: e.allFlows ?? false,
        values: e.values ?? {},
        targets: {},
      }
      if (e.servers) env.servers = e.servers
      if (e.network) env.network = { allow: [...new Set(e.network.allow.map(hostOnly))] }
      if (e.redact) env.redact = e.redact
      if (e.publishSince !== undefined) env.publishSince = e.publishSince
      if (e.publishUrl !== undefined) env.publishUrl = e.publishUrl
      for (const [target, override] of Object.entries(e.targets ?? {})) {
        env.targets[target] = { ...override }
        if (override.build) env.targets[target].build = builds(override.build, dir)
      }
      config.environments[name] = env
    }
  }
  return config
}

/** The config as one environment sees it: its targets, its servers and its own store folder. */
export interface Selected {
  config: Config
  env?: string // undefined when the config has no environments
  storeDir: string // absolute: <store>/<env>, or <store> without environments
  /** Set when `<store>` still holds a store from before environments, which no command reads. */
  notice?: string
}

/**
 * Picks an environment (`name`, or the default when undefined) and applies its targets and
 * servers. Throws with a plain sentence on an unknown name, or on a name when the config has no
 * environments. The config passed in is not changed.
 */
export function selectEnvironment(config: Config, name: string | undefined): Selected {
  if (!config.environments) {
    if (name !== undefined) throw new Error('This config has no environments; leave out --env.')
    return { config, storeDir: resolve(config.dir, config.store) }
  }
  const all = Object.values(config.environments)
  const env = name === undefined ? all.find((e) => e.default) : config.environments[name]
  if (!env)
    throw new Error(
      `There is no environment named \`${name}\`; the config has ${all.map((e) => `\`${e.name}\``).join(', ')}.`,
    )
  const targets: Record<string, TargetConfig> = {}
  for (const [key, target] of Object.entries(config.targets)) {
    const override = env.targets[key]
    if (!override) {
      targets[key] = target
      continue
    }
    const merged: TargetConfig = { ...target, ...override }
    if (target.build || override.build) merged.build = { ...target.build, ...override.build }
    targets[key] = merged
  }
  const store = join(config.store, env.name)
  const applied: Config = { ...config, targets, store }
  if (config.servers && env.servers)
    applied.servers = config.servers.filter((s) => env.servers?.includes(s.name))
  // An environment that names its hosts replaces the top list: a production run reaches production's
  // hosts, and a local run still reaches only the Mac.
  if (env.network) applied.network = env.network
  // The same for `redact`: an environment that lists its own rules publishes with those only.
  if (env.redact) applied.redact = env.redact
  if (env.publishSince !== undefined) applied.publishSince = env.publishSince
  if (env.publishUrl !== undefined) applied.publishUrl = env.publishUrl
  const storeDir = resolve(config.dir, store)
  const selected: Selected = { config: applied, env: env.name, storeDir }
  // A store made before the config had environments sits at the root, where nothing reads it
  // now. Say so, and leave the files to the user: moving them is their call.
  const root = resolve(config.dir, config.store)
  if (existsSync(join(root, 'store.sqlite')) && !existsSync(join(storeDir, 'store.sqlite')))
    selected.notice = `The store at ${root} is from before environments, and no command reads it now. To keep its history, move it into ${storeDir}: store.sqlite (with its -shm and -wal files), objects and runs.`
  return selected
}

/** Below this length a secret is refused: masking is by value, and a short one hides common text. */
export const SECRET_MIN = 8

export interface Applied extends Selected {
  values: Record<string, string> // known to every flow from its first step, as if saved
  secrets: Map<string, string> // a `fromEnv` value -> its variable's name, for masking
}

/**
 * The config as one environment sees it, with its values read. Throws with a plain sentence on
 * an unknown name, a missing variable, or a secret too short to mask.
 */
export function applyEnvironment(
  config: Config,
  name: string | undefined,
  getenv: (key: string) => string | undefined = (k) => process.env[k],
): Applied {
  const selected = selectEnvironment(config, name)
  const values: Record<string, string> = {}
  const secrets = new Map<string, string>()
  const env = selected.env === undefined ? undefined : config.environments?.[selected.env]
  for (const [key, source] of Object.entries<ValueSource>(env?.values ?? {})) {
    if (typeof source === 'string') {
      values[key] = source
      continue
    }
    const v = getenv(source.fromEnv)
    if (v === undefined || v === '')
      throw new Error(
        `The environment \`${selected.env}\` reads the value \`${key}\` from the variable ${source.fromEnv}, which is not set.`,
      )
    if (v.length < SECRET_MIN)
      throw new Error(
        `The variable ${source.fromEnv} (the value \`${key}\`) has ${v.length} characters; a secret needs at least ${SECRET_MIN}, because the run log hides it by its text and a short one would hide every match of it.`,
      )
    values[key] = v
    secrets.set(v, source.fromEnv)
  }
  return { ...selected, values, secrets }
}
