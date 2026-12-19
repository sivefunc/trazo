import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  applyEnvironment,
  ConfigError,
  type Diagnostic,
  expandVars,
  FULL,
  SPEED_ENV,
  withSpeedEnv,
  loadConfig,
  selectEnvironment,
  speedProfile,
} from '../src/index.ts'

/** The config with one server whose `ready:` is the given YAML; its diagnostics, or the config. */
function withReady(ready: string) {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-config-'))
  try {
    const file = join(dir, 'flows.config.yaml')
    writeFileSync(
      file,
      `servers:\n  - name: api\n    command: node api.ts\n    ready: ${ready}\ntargets:\n  api: { kind: backend, url: http://127.0.0.1:4010/api }\n`,
    )
    try {
      return { config: loadConfig(file), diagnostics: [] as Diagnostic[] }
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e
      return { config: undefined, diagnostics: e.diagnostics }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('`ready` is still a plain URL', () => {
  const { config, diagnostics } = withReady('http://127.0.0.1:4010/api/health')
  assert.deepEqual(diagnostics, [])
  assert.equal(config?.servers?.[0]?.ready, 'http://127.0.0.1:4010/api/health')
})

test('`ready` can name the status and the text the answer must have', () => {
  const { config, diagnostics } = withReady(
    `{ url: http://127.0.0.1:4010/api/health, status: 200, contains: '"ok":true' }`,
  )
  assert.deepEqual(diagnostics, [])
  assert.deepEqual(config?.servers?.[0]?.ready, {
    url: 'http://127.0.0.1:4010/api/health',
    status: 200,
    contains: '"ok":true',
  })
  assert.deepEqual(withReady('{ url: http://127.0.0.1:4010/ }').diagnostics, [])
})

test('a bad `ready` object is refused, each key with its own message', () => {
  const messages = (ready: string) => withReady(ready).diagnostics.map((d) => d.message)
  assert.deepEqual(messages('{ url: http://x/, status: 99 }'), [
    'Server 1, `ready`, `status` must be at least 100.',
  ])
  assert.deepEqual(messages('{ url: http://x/, status: 600 }'), [
    'Server 1, `ready`, `status` must be at most 599.',
  ])
  assert.deepEqual(messages(`{ url: http://x/, status: '200' }`), [
    'Server 1, `ready`, `status` must be a whole number.',
  ])
  assert.deepEqual(messages(`{ url: http://x/, contains: '' }`), [
    'Server 1, `ready`, `contains` must not be empty.',
  ])
  assert.deepEqual(messages('{ status: 200 }'), ['Server 1, `ready` is missing `url`.'])
  assert.deepEqual(messages('{ url: http://x/, body: ok }'), [
    'Unknown key `body` in server 1, `ready`.',
  ])
})

// Environments (spec 6.1): a config file in a temp folder, loaded; its config or its diagnostics.
function load(yaml: string) {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-env-'))
  try {
    const file = join(dir, 'flows.config.yaml')
    writeFileSync(file, yaml)
    try {
      return { dir, config: loadConfig(file), diagnostics: [] as Diagnostic[] }
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e
      return { dir, config: undefined, diagnostics: e.diagnostics }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const twoEnvs = `store: .trazo
servers:
  - { name: api, command: node api.ts, ready: http://127.0.0.1:4010/ }
  - { name: web, command: node web.ts, ready: http://127.0.0.1:8081/ }
targets:
  mobile: { kind: app, web: http://127.0.0.1:8081, build: { ios: builds/App.app, android: builds/app.apk } }
  api: { kind: backend, url: http://127.0.0.1:4010/api }
environments:
  local:
    default: true
    values: { pin: '123456' }
  staging:
    servers: [api]
    values: { user: { fromEnv: TRAZO_TEST_USER }, pin: { fromEnv: TRAZO_TEST_PIN } }
    targets:
      mobile: { web: http://127.0.0.1:9000, build: { android: other/app.apk } }
  live:
    protected: true
    servers: []
`

const env = (vars: Record<string, string>) => (k: string) => vars[k]

test('an environment overrides one target and leaves the others as they are', () => {
  const { config, dir } = load(twoEnvs)
  assert.ok(config)
  const applied = applyEnvironment(
    config,
    'staging',
    env({ TRAZO_TEST_USER: 'someone@example.test', TRAZO_TEST_PIN: '12345678' }),
  )
  assert.equal(applied.config.targets.mobile?.web, 'http://127.0.0.1:9000')
  // `build` is merged per key: the iOS build stays, the Android one is the environment's.
  assert.deepEqual(applied.config.targets.mobile?.build, {
    ios: join(dir, 'builds/App.app'),
    android: join(dir, 'other/app.apk'),
  })
  assert.equal(applied.config.targets.api, config.targets.api)
  // The config passed in is not changed.
  assert.equal(config.targets.mobile?.web, 'http://127.0.0.1:8081')
})

test("an environment's servers: left out is all of them, a list keeps those, [] keeps none", () => {
  const { config } = load(twoEnvs)
  assert.ok(config)
  const names = (name: string | undefined) =>
    selectEnvironment(config, name).config.servers?.map((s) => s.name)
  assert.deepEqual(names(undefined), ['api', 'web'])
  assert.deepEqual(names('staging'), ['api'])
  assert.deepEqual(names('live'), [])
})

test('fromEnv values are read, listed as secrets, and refused when missing or short', () => {
  const { config } = load(twoEnvs)
  assert.ok(config)
  const applied = applyEnvironment(
    config,
    'staging',
    env({ TRAZO_TEST_USER: 'someone@example.test', TRAZO_TEST_PIN: '12345678' }),
  )
  assert.deepEqual(applied.values, { user: 'someone@example.test', pin: '12345678' })
  assert.deepEqual(
    [...applied.secrets],
    [
      ['someone@example.test', 'TRAZO_TEST_USER'],
      ['12345678', 'TRAZO_TEST_PIN'],
    ],
  )
  assert.throws(
    () => applyEnvironment(config, 'staging', env({ TRAZO_TEST_USER: 'someone@example.test' })),
    /reads the value `pin` from the variable TRAZO_TEST_PIN, which is not set/,
  )
  // A 4-digit secret would hide every `1234` in the log: refused when the environment loads.
  assert.throws(
    () =>
      applyEnvironment(
        config,
        'staging',
        env({ TRAZO_TEST_USER: 'someone@example.test', TRAZO_TEST_PIN: '1234' }),
      ),
    /TRAZO_TEST_PIN \(the value `pin`\) has 4 characters; a secret needs at least 8/,
  )
  // Plain values are no secrets.
  const local = applyEnvironment(config, undefined, env({}))
  assert.deepEqual(local.values, { pin: '123456' })
  assert.equal(local.secrets.size, 0)
})

test('each environment has its own store folder; the default is used without a name', () => {
  const { config, dir } = load(twoEnvs)
  assert.ok(config)
  const local = selectEnvironment(config, undefined)
  assert.equal(local.env, 'local')
  assert.equal(local.storeDir, join(dir, '.trazo', 'local'))
  assert.equal(selectEnvironment(config, 'live').storeDir, join(dir, '.trazo', 'live'))
  assert.throws(() => selectEnvironment(config, 'nowhere'), /no environment named `nowhere`/)
})

test('a config without environments is returned as it is, and refuses a name', () => {
  const { config, dir } = load(
    'targets:\n  api: { kind: backend, url: http://127.0.0.1:4010/api }\n',
  )
  assert.ok(config)
  const applied = applyEnvironment(config, undefined, env({}))
  assert.equal(applied.config, config)
  assert.equal(applied.env, undefined)
  assert.equal(applied.storeDir, join(dir, '.trazo'))
  assert.throws(() => applyEnvironment(config, 'local'), /no environments; leave out --env/)
})

test('`~/` paths in store, repos and build start at the home folder', () => {
  const { config, dir } = load(`store: ~/trazo-store
repos: { app: ~/code/app, here: .. }
targets:
  mobile: { kind: app, build: { ios: ~/builds/App.app, android: out/app.apk } }
`)
  assert.ok(config)
  assert.equal(config.store, join(homedir(), 'trazo-store'))
  assert.deepEqual(config.repos, { app: join(homedir(), 'code/app'), here: '..' })
  assert.deepEqual(config.targets.mobile?.build, {
    ios: join(homedir(), 'builds/App.app'),
    android: join(dir, 'out/app.apk'),
  })
})

test('a repos folder may name a variable, with a default, as a shell reads it', () => {
  // biome-ignore-start lint/suspicious/noTemplateCurlyInString: a repos folder writes ${NAME} in a plain string.
  const env = (vars: Record<string, string>) => (k: string) => vars[k]
  const folder = '${OTHER_DIR:-~/code/other}'
  assert.equal(expandVars(folder, env({ OTHER_DIR: '/work/other-copy' })), '/work/other-copy')
  assert.equal(expandVars(folder, env({})), '~/code/other')
  assert.equal(expandVars(folder, env({ OTHER_DIR: '' })), '~/code/other')
  assert.equal(expandVars('${A}/x/${B:-b}', env({ A: '/a' })), '/a/x/b')
  assert.equal(expandVars('/plain/$HOME/path', env({ HOME: '/h' })), '/plain/$HOME/path')
  // biome-ignore-end lint/suspicious/noTemplateCurlyInString: until here.
})

test('environment errors the schema cannot see, each on its line', () => {
  const lines = (yaml: string) =>
    load(yaml).diagnostics.map((d) => `${d.line}:${d.col} ${d.code} ${d.message}`)
  const head = `servers:
  - { name: api, command: node api.ts, ready: http://127.0.0.1:4010/ }
targets:
  site: { kind: site, url: http://127.0.0.1:4010/ }
environments:
`
  assert.deepEqual(lines(`${head}  a: { values: { x: y } }\n`), [
    '5:1 env-default One environment needs `default: true`: the one a run uses without `--env`.',
  ])
  assert.deepEqual(lines(`${head}  a: { default: true }\n  b: { default: true }\n`), [
    '7:8 env-default Only one environment can be the default; `a` already is.',
  ])
  assert.deepEqual(lines(`${head}  a: { default: true, protected: true }\n`), [
    '6:23 env-protected-default The environment `a` is protected, so it cannot be the default: a protected one runs only when `--env` names it.',
  ])
  assert.deepEqual(
    lines(
      `${head}  a:\n    default: true\n    servers: [api, web]\n    targets:\n      nope: { url: http://x/ }\n      site: { build: { ios: a.app } }\n`,
    ),
    [
      '8:20 env-server There is no server named `web` in `servers:`.',
      '10:7 env-target There is no target named `nope`; an environment changes targets, it cannot add one.',
      '11:15 build-kind `build:` is for app targets, and `site` is a site.',
    ],
  )
  assert.deepEqual(
    lines('targets:\n  api: { kind: backend, url: http://x/, build: { android: a.apk } }\n'),
    ['2:41 build-kind `build:` is for app targets, and `api` is a backend.'],
  )
  assert.deepEqual(
    lines(
      'devices: { physical: refuse }\ntargets:\n  web: { kind: site, url: http://x/, resetKeychain: true }\n',
    ),
    ['3:38 keychain-kind `resetKeychain:` is for app targets, and `web` is a site.'],
  )
  // The schema: a fromEnv name is upper case, and an environment takes no unknown key.
  assert.deepEqual(
    load(
      `${head}  a: { default: true, values: { x: { fromEnv: lower } }, extra: 1 }\n`,
    ).diagnostics.map((d) => d.message),
    [
      'Environment `a`, value `x`, `fromEnv` is not valid: a variable name is upper-case letters, digits and `_`, such as `APP_PIN`.',
      'Unknown key `extra` in environment `a`.',
    ],
  )
})

test('`network.allow` lists hosts: off when left out, a port dropped, a bad entry refused', () => {
  const site = 'targets:\n  site: { kind: site, url: http://127.0.0.1:4010/ }\n'
  assert.equal(load(site).config?.network, undefined)
  const on = load(
    `network:\n  allow: [127.0.0.1, LocalHost, '127.0.0.1:4010', 10.0.2.2, '[::1]:8081']\n${site}`,
  )
  assert.deepEqual(on.diagnostics, [])
  assert.deepEqual(on.config?.network, { allow: ['127.0.0.1', 'localhost', '10.0.2.2', '[::1]'] })
  // An empty list blocks every host.
  assert.deepEqual(load(`network: { allow: [] }\n${site}`).config?.network, { allow: [] })

  const messages = (yaml: string) => load(yaml + site).diagnostics.map((d) => d.message)
  assert.match(messages('network: { allow: [4010] }\n')[0] ?? '', /a host is an exact name or IP/)
  for (const bad of ['http://127.0.0.1', '*.example.test', 'host/path'])
    assert.match(
      messages(`network: { allow: ['${bad}'] }\n`)[0] ?? '',
      /a host is an exact name or IP/,
      bad,
    )
  assert.match(messages('network: { allow: localhost }\n')[0] ?? '', /network/)
  assert.match(messages('network: {}\n')[0] ?? '', /allow/)
  assert.match(messages('network: { allow: [], block: [] }\n')[0] ?? '', /Unknown key `block`/)
})

test("an environment's `network` replaces the top list for its runs; the others keep the top one", () => {
  const yaml = [
    'network: { allow: [127.0.0.1, localhost] }',
    'targets:',
    '  site: { kind: site, url: http://127.0.0.1:4010/ }',
    'environments:',
    '  local: { default: true }',
    '  live:',
    '    protected: true',
    "    network: { allow: [Live.Example.Test, 'api.example.test:443'] }",
    '    targets: { site: { url: https://live.example.test/ } }',
    '',
  ].join('\n')
  const { config, diagnostics } = load(yaml)
  assert.deepEqual(diagnostics, [])
  assert.ok(config)
  assert.deepEqual(selectEnvironment(config, undefined).config.network, {
    allow: ['127.0.0.1', 'localhost'],
  })
  assert.deepEqual(selectEnvironment(config, 'live').config.network, {
    allow: ['live.example.test', 'api.example.test'],
  })
  // The config passed in keeps its own list.
  assert.deepEqual(config.network, { allow: ['127.0.0.1', 'localhost'] })
  const bad = load(yaml.replace("'api.example.test:443'", "'https://api.example.test'"))
  assert.match(bad.diagnostics[0]?.message ?? '', /a host is an exact name or IP/)
})

test("`redact` rules: checked, and an environment's own list replaces the top one", () => {
  const yaml = [
    "redact: [{ target: site, text: 'secret-\\d+' }]",
    'targets:',
    '  site: { kind: site, url: http://127.0.0.1:4010/ }',
    'environments:',
    '  local: { default: true }',
    '  live:',
    "    redact: [{ target: site, screens: [panel, index], text: '\\d' }]",
    '',
  ].join('\n')
  const { config, diagnostics } = load(yaml)
  assert.deepEqual(diagnostics, [])
  assert.ok(config)
  assert.deepEqual(selectEnvironment(config, undefined).config.redact, [
    { target: 'site', text: 'secret-\\d+' },
  ])
  assert.deepEqual(selectEnvironment(config, 'live').config.redact, [
    { target: 'site', screens: ['panel', 'index'], text: '\\d' },
  ])
  const messages = (y: string) => load(y).diagnostics.map((d) => `${d.line} ${d.code} ${d.message}`)
  assert.deepEqual(messages(yaml.replace('target: site, text', 'target: nope, text')), [
    '1 redact-target There is no target named `nope` to redact.',
  ])
  assert.match(
    messages(yaml.replace("'secret-\\d+'", "'(open'"))[0] ?? '',
    /^1 redact-text `\(open` is not a regular expression/,
  )
  assert.deepEqual(messages(yaml.replace("'secret-\\d+'", "'x*'")), [
    "1 redact-text `x*` matches empty text; a redact rule's `text` must match at least one character.",
  ])
  assert.match(messages(yaml.replace("text: 'secret", "txt: 'secret"))[0] ?? '', /text/)
})

test("`publishSince`: text, and an environment's own replaces the top one", () => {
  const yaml = [
    "publishSince: '2026-01-05T10:00:00Z'",
    'targets:',
    '  site: { kind: site, url: http://127.0.0.1:4010/ }',
    'environments:',
    '  local: { default: true }',
    '  live: { publishSince: 20260105-101500-ab12 }',
    '',
  ].join('\n')
  const { config, diagnostics } = load(yaml)
  assert.deepEqual(diagnostics, [])
  assert.ok(config)
  assert.equal(selectEnvironment(config, undefined).config.publishSince, '2026-01-05T10:00:00Z')
  assert.equal(selectEnvironment(config, 'live').config.publishSince, '20260105-101500-ab12')
  assert.match(
    load(yaml.replace("'2026-01-05T10:00:00Z'", "''")).diagnostics[0]?.message ?? '',
    /publishSince/,
  )
})

test("`publishUrl` and `startView`: checked, and an environment's address replaces the top one", () => {
  const yaml = [
    'publishUrl: https://example.org/trazo/',
    'startView: map',
    'targets:',
    '  site: { kind: site, url: http://127.0.0.1:4010/ }',
    'environments:',
    '  local: { default: true }',
    '  live: { publishUrl: https://example.org/live/ }',
    '',
  ].join('\n')
  const { config, diagnostics } = load(yaml)
  assert.deepEqual(diagnostics, [])
  assert.ok(config)
  assert.equal(config.startView, 'map')
  assert.equal(selectEnvironment(config, undefined).config.publishUrl, 'https://example.org/trazo/')
  assert.equal(selectEnvironment(config, 'live').config.publishUrl, 'https://example.org/live/')
  assert.match(
    load(yaml.replace('https://example.org/trazo/', 'example.org/trazo')).diagnostics[0]?.message ??
      '',
    /publishUrl/,
  )
  assert.match(
    load(yaml.replace('startView: map', 'startView: maps')).diagnostics[0]?.message ?? '',
    /startView/,
  )
})

test("a target's openTimeout: checked, and an environment can raise it", () => {
  const yaml = [
    'targets:',
    '  site: { kind: site, url: http://127.0.0.1:4010/ }',
    'environments:',
    '  local: { default: true }',
    '  live: { targets: { site: { url: https://live.example.test/, openTimeout: 60000 } } }',
    '',
  ].join('\n')
  const { config, diagnostics } = load(yaml)
  assert.deepEqual(diagnostics, [])
  assert.ok(config)
  assert.equal(selectEnvironment(config, undefined).config.targets.site?.openTimeout, undefined)
  assert.equal(selectEnvironment(config, 'live').config.targets.site?.openTimeout, 60000)
  const low = load(yaml.replace('openTimeout: 60000', 'openTimeout: 10'))
  assert.match(low.diagnostics[0]?.message ?? '', /openTimeout/)
})

test('allFlows: read as given, false when left out, refused on a protected environment', () => {
  const yaml = (live: string) =>
    [
      'targets:',
      '  site: { kind: site, url: http://127.0.0.1:4010/ }',
      'environments:',
      '  local: { default: true }',
      '  branch: { allFlows: true }',
      `  live: ${live}`,
      '',
    ].join('\n')
  const ok = load(yaml('{ protected: true }'))
  assert.deepEqual(ok.diagnostics, [])
  assert.equal(ok.config?.environments?.branch?.allFlows, true)
  assert.equal(ok.config?.environments?.local?.allFlows, false)
  const bad = load(yaml('{ protected: true, allFlows: true }'))
  assert.match(
    bad.diagnostics.map((d) => d.message).join('\n'),
    /is protected, so it cannot take every flow/,
  )
})

/** A config with the given `speed:` YAML; its diagnostics as `line code message`, or the config. */
function withSpeed(speed: string) {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-config-'))
  try {
    const file = join(dir, 'flows.config.yaml')
    writeFileSync(
      file,
      `targets:\n  api: { kind: backend, url: http://127.0.0.1:4010/api }\nspeed:\n${speed}`,
    )
    try {
      return { config: loadConfig(file), errors: [] as string[] }
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e
      return {
        config: undefined,
        errors: e.diagnostics.map((d) => `${d.line} ${d.code} ${d.message}`),
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('speed profiles: what a profile leaves out is as in `full`; the run picks one', (t) => {
  // The run's own overrides (TRAZO_DRIVE=maestro, say) would change what this test reads: none here.
  const saved = Object.values(SPEED_ENV).map(({ name }) => [name, process.env[name]] as const)
  for (const [name] of saved) delete process.env[name]
  t.after(() => {
    for (const [name, value] of saved) if (value !== undefined) process.env[name] = value
  })
  const { config, errors } = withSpeed(
    '  default: fast\n  profiles:\n    fast: { shortcuts: once, animations: off }\n',
  )
  assert.deepEqual(errors, [])
  if (!config) return
  assert.deepEqual(speedProfile(config), {
    name: 'fast',
    shortcuts: 'once',
    animations: 'off',
    settle: 'normal',
    start: 'relaunch',
    drive: 'agent',
    stillShots: 'changed',
    captureSave: 'background',
  })
  assert.deepEqual(speedProfile(config, 'full'), FULL)
  assert.throws(
    () => speedProfile(config, 'turbo'),
    /There is no speed profile named `turbo`; the config has `full`, `fast`\./,
  )
})

test('speed: `full` cannot be redefined, `default` must name a profile, values are checked', () => {
  assert.deepEqual(
    withSpeed('  default: quick\n  profiles:\n    full: { settle: quick }\n').errors,
    [
      '6 speed-full `full` is built in (shortcuts never, animations on, settle normal) and cannot be redefined; give the profile another name.',
      '4 speed-default There is no speed profile named `quick` in `speed.profiles`.',
    ],
  )
  const bad = withSpeed('  profiles:\n    fast: { shortcuts: sometimes }\n').errors
  assert.equal(bad.length, 1)
  assert.match(bad[0] ?? '', /^5 /)
  assert.match(bad[0] ?? '', /shortcuts/)
})

test('speed: an environment variable changes a key for one run; a value the key does not take throws', () => {
  const p = { ...FULL, name: 'fast', drive: 'maestro' as const }
  assert.equal(withSpeedEnv(p, { TRAZO_DRIVE: 'agent' }).drive, 'agent')
  assert.equal(withSpeedEnv(p, { TRAZO_STILL_SHOTS: 'always' }).stillShots, 'always')
  assert.equal(withSpeedEnv(p, { TRAZO_CAPTURE_SAVE: 'inline' }).captureSave, 'inline')
  assert.equal(withSpeedEnv(p, { TRAZO_START: 'reset' }).start, 'reset')
  assert.deepEqual(withSpeedEnv(p, {}), p)
  assert.throws(
    () => withSpeedEnv(p, { TRAZO_DRIVE: 'detox' }),
    /TRAZO_DRIVE=detox is not a value of `drive`; it takes `maestro` or `agent`\./,
  )
})
