import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import {
  type Diagnostic,
  loadConfig,
  loadFlows,
  type ProviderCaps,
  uploadPath,
  validate,
} from '../src/index.ts'

// Each flow under fixtures/validate/flows breaks one rule; base and value-from-base break none.
const config = loadConfig(join(import.meta.dirname, 'fixtures/validate/flows.config.yaml'))
const loaded = loadFlows(config)
const maestro: ProviderCaps = {
  actions: ['tap', 'click', 'type', 'scroll', 'swipe', 'back', 'wait', 'open'],
  selectors: ['text', 'id'],
}
const playwright: ProviderCaps = {
  actions: ['tap', 'click', 'type', 'scroll', 'back', 'upload', 'wait', 'open'],
  selectors: ['text', 'id'],
}
const all = [
  ...loaded.diagnostics,
  ...validate(config, loaded.flows, { ios: maestro, android: maestro, web: playwright }),
]

function of(flowFile: string): Pick<Diagnostic, 'line' | 'severity' | 'code' | 'message'>[] {
  return all
    .filter((d) => basename(d.file) === `${flowFile}.flow.yaml`)
    .map(({ line, severity, code, message }) => ({ line, severity, code, message }))
}

test('flows that break no rule have no diagnostics', () => {
  assert.deepEqual(of('base'), [])
  assert.deepEqual(of('value-from-base'), [])
})

test('unknown target in on:', () => {
  assert.deepEqual(of('unknown-target'), [
    {
      line: 4,
      severity: 'error',
      code: 'target',
      message: 'The target `nowhere` is not in the config.',
    },
  ])
})

test('call: on an app target, do: on a backend target', () => {
  assert.deepEqual(
    of('call-on-app').map((d) => d.code),
    ['backend-only'],
  )
  assert.deepEqual(
    of('do-on-backend').map((d) => d.code),
    ['backend-key', 'backend-empty'],
  )
})

test('wait on a call only goes with GET', () => {
  assert.deepEqual(
    of('call-wait-post').map((d) => [d.line, d.code]),
    [[5, 'call-wait-get']],
  )
})

test('an app step without screen: and without only: is a warning', () => {
  assert.deepEqual(of('no-screen'), [
    {
      line: 4,
      severity: 'warning',
      code: 'no-screen',
      message:
        'This app step names no `screen:`; add one, or `only:` if the step is for some platforms.',
    },
  ])
})

test('from: names a flow that does not exist, or a screen that flow never reaches', () => {
  assert.deepEqual(
    of('from-missing-flow').map((d) => [d.line, d.code]),
    [[3, 'from-flow']],
  )
  assert.deepEqual(of('from-missing-screen'), [
    {
      line: 3,
      severity: 'error',
      code: 'from-screen',
      message: 'The flow `base` never reaches the screen `nowhere`.',
    },
  ])
})

test('from: a screen that only some platforms reach is an error on the others', () => {
  assert.deepEqual(of('split-done'), [])
  assert.deepEqual(of('from-web-only-screen'), [
    {
      line: 3,
      severity: 'error',
      code: 'from-screen',
      message: 'The flow `split-done` never reaches the screen `done` on ios, android.',
    },
  ])
})

test('a value used before any earlier step saves it, and only there', () => {
  // The diagnostic points at the value that uses it (line 5), not at the step (line 4).
  assert.deepEqual(of('value-before-save'), [
    {
      line: 5,
      severity: 'error',
      code: 'value-before-save',
      message: 'The value `requestId` is used before any earlier step saves it.',
    },
  ])
})

test('an action the provider of a platform does not support, unless only: excludes it', () => {
  // The step on line 4 uploads on every platform, and the diagnostic points at the
  // action (line 7); the step on line 8 has only: [web] and passes.
  assert.deepEqual(of('upload-on-app'), [
    {
      line: 7,
      severity: 'error',
      code: 'action',
      message:
        '`upload` is not supported by the `maestro` provider (ios, android); limit the step with `only:`.',
    },
  ])
  assert.deepEqual(
    of('swipe-on-site').map((d) => [d.line, d.code]),
    [[6, 'action']],
  )
})

test('upload.file that does not exist', () => {
  assert.deepEqual(
    of('upload-missing-file').map((d) => [d.line, d.code]),
    [[7, 'upload-file']],
  )
})

test('use: names a flow that does not exist, and cycles name their chain', () => {
  assert.deepEqual(
    of('use-missing').map((d) => d.code),
    ['use-flow'],
  )
  assert.match(of('cycle-a')[0]?.message ?? '', /cycle-a → cycle-b → cycle-a/)
})

test('duplicate flow names are reported on both files', () => {
  assert.deepEqual(of('dup-a'), [
    {
      line: 1,
      severity: 'error',
      code: 'duplicate-name',
      message: 'The flow name `dup` is also used by flows/sub/dup-b.flow.yaml.',
    },
  ])
  assert.deepEqual(of('dup-b'), [
    {
      line: 1,
      severity: 'error',
      code: 'duplicate-name',
      message: 'The flow name `dup` is also used by flows/dup-a.flow.yaml.',
    },
  ])
})

// Environments and `localStorage:`, on a project written to a temp folder.
function check(configYaml: string, flows: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-validate-'))
  try {
    writeFileSync(join(dir, 'flows.config.yaml'), configYaml)
    mkdirSync(join(dir, 'flows'))
    for (const [name, yaml] of Object.entries(flows))
      writeFileSync(join(dir, 'flows', `${name}.flow.yaml`), yaml)
    const cfg = loadConfig(join(dir, 'flows.config.yaml'))
    const got = loadFlows(cfg)
    const web: ProviderCaps = { ...playwright, actions: [...playwright.actions, 'localStorage'] }
    return [
      ...got.diagnostics,
      ...validate(cfg, got.flows, { ios: maestro, android: maestro, web }),
    ].map((d) => `${basename(d.file)}:${d.line} ${d.code} ${d.message}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const envConfig = `targets:
  mobile: { kind: app, web: http://127.0.0.1:8081 }
  site: { kind: site, url: http://127.0.0.1:4010 }
  api: { kind: backend, url: http://127.0.0.1:4010/api }
environments:
  local: { default: true, values: { user: a@example.test, token: t } }
  staging: { values: { user: { fromEnv: STAGING_USER } } }
`

test("a flow's environment that does not exist is an error on its line", () => {
  assert.deepEqual(
    check(envConfig, {
      f: 'name: f\ntitle: F\nenvironments: [staging, nowhere]\nsteps:\n  - on: api\n    run: "true"\n',
    }),
    ['f.flow.yaml:3 environment There is no environment named `nowhere` in the config.'],
  )
})

test('a flow pulled in by `use:` must list the environments of the flow that pulls it', () => {
  const api = '  - on: api\n    run: "true"\n'
  assert.deepEqual(
    check(envConfig, {
      helper: `name: helper\ntitle: H\nsteps:\n${api}`,
      f: `name: f\ntitle: F\nenvironments: [staging]\nsteps:\n  - use: helper\n`,
    }),
    [
      'f.flow.yaml:5 environment-pulled The flow `helper` runs inside this one on `staging`, but its file does not list it in `environments:`.',
    ],
  )
  // Listed in both: nothing to say.
  assert.deepEqual(
    check(envConfig, {
      helper: `name: helper\ntitle: H\nenvironments: [staging]\nsteps:\n${api}`,
      f: `name: f\ntitle: F\nenvironments: [staging]\nsteps:\n  - use: helper\n`,
    }),
    [],
  )
})

test('localStorage: on a site, on a web-only app step, and nowhere else', () => {
  const flow = (steps: string) => `name: f\ntitle: F\nsteps:\n${steps}`
  assert.deepEqual(
    check(envConfig, {
      f: flow(
        `  - on: site\n    localStorage: { token: "\${token}" }\n    open: /\n  - on: mobile\n    only: [web]\n    localStorage: { token: "\${token}" }\n`,
      ),
    }),
    [],
  )
  assert.deepEqual(
    check(envConfig, {
      f: flow(
        '  - on: mobile\n    screen: home\n    localStorage: { token: x }\n  - on: api\n    run: "true"\n    localStorage: { token: x }\n',
      ),
    }),
    [
      'f.flow.yaml:6 action `localStorage` is not supported by the `maestro` provider (ios, android); limit the step with `only:`.',
      'f.flow.yaml:9 backend-key `localStorage:` does not work on `api`, a backend target.',
    ],
  )
})

test('a value every environment of the flow gives counts as saved; one that some lack does not', () => {
  const uses = (envs: string) =>
    `name: f\ntitle: F\n${envs}steps:\n  - on: api\n    run: echo \${user}\n  - on: api\n    run: echo \${token}\n`
  // Only on the default: both values are given.
  assert.deepEqual(check(envConfig, { f: uses('') }), [])
  // Also on staging, which gives `user` but not `token`.
  assert.deepEqual(check(envConfig, { f: uses('environments: [staging]\n') }), [
    'f.flow.yaml:8 value-before-save The value `token` is used before any earlier step saves it.',
  ])
})

// `shortcut:` (speed spec 3.2): each rule is an error on the `shortcut:` line, naming the flow.
const plainConfig = `targets:
  mobile: { kind: app, web: http://127.0.0.1:8081 }
  api: { kind: backend, url: http://127.0.0.1:4010/api }
`
const signInFlow = `name: sign-in
title: Sign in
steps:
  - on: mobile
    screen: welcome
  - on: mobile
    screen: home
    save: { token: { textOf: Token } }
`
/** A flow named `name` standing in for `sign-in`, its steps from the YAML list given. */
const shortcutFlow = (name: string, steps: string, of = 'sign-in') =>
  `name: ${name}\ntitle: Quick\nshortcut: ${of}\nsteps:\n${steps}`
const quickSteps = `  - on: api
    call: { method: POST, path: /test/session }
    save: { token: { json: token } }
  - on: mobile
    screen: home
    open: /enter
`

test('`shortcuts: never` goes on a `use:` step, and is the only value', () => {
  const user = (key: string) =>
    `name: user\ntitle: User\nsteps:\n  - use: sign-in\n    ${key}\n  - on: mobile\n    screen: done\n`
  assert.deepEqual(
    check(plainConfig, { 'sign-in': signInFlow, user: user('shortcuts: never') }),
    [],
  )
  assert.deepEqual(check(plainConfig, { 'sign-in': signInFlow, user: user('shortcuts: once') }), [
    'user.flow.yaml:5 schema-enum Step 1, `shortcuts` must be one of `never`.',
  ])
  const onStep = `name: user\ntitle: User\nsteps:\n  - on: mobile\n    screen: done\n    shortcuts: never\n`
  assert.deepEqual(check(plainConfig, { user: onStep }), [
    'user.flow.yaml:6 schema-propertyNames The key `shortcuts` in step 1 is not allowed: `shortcuts:` goes on a `use:` step only.',
  ])
})

test('a shortcut that ends where its flow ends and saves its values is valid', () => {
  assert.deepEqual(
    check(plainConfig, { 'sign-in': signInFlow, quick: shortcutFlow('quick', quickSteps) }),
    [],
  )
})

test('a shortcut for a flow that does not exist, or for a flow that has one already', () => {
  assert.deepEqual(check(plainConfig, { quick: shortcutFlow('quick', quickSteps, 'nowhere') }), [
    'quick.flow.yaml:3 shortcut-flow The flow `nowhere` named in `shortcut:` does not exist.',
  ])
  assert.deepEqual(
    check(plainConfig, {
      'sign-in': signInFlow,
      quick: shortcutFlow('quick', quickSteps),
      fast: shortcutFlow('fast', quickSteps),
    }),
    [
      'fast.flow.yaml:3 shortcut-twice The flow `sign-in` has another shortcut: `quick`; a flow has one.',
      'quick.flow.yaml:3 shortcut-twice The flow `sign-in` has another shortcut: `fast`; a flow has one.',
    ],
  )
})

test('a shortcut for a shortcut, and a shortcut that pulls in its flow', () => {
  assert.deepEqual(
    check(plainConfig, {
      'sign-in': signInFlow,
      quick: shortcutFlow('quick', quickSteps),
      quicker: shortcutFlow('quicker', quickSteps, 'quick'),
    }),
    [
      'quicker.flow.yaml:3 shortcut-of-shortcut The flow `quick` is itself a shortcut (for `sign-in`); a shortcut stands in for a flow that is not one.',
    ],
  )
  assert.deepEqual(
    check(plainConfig, {
      'sign-in': signInFlow,
      wrapper: 'name: wrapper\ntitle: W\nsteps:\n  - use: sign-in\n',
      quick: shortcutFlow('quick', '  - use: wrapper\n'),
    }),
    [
      'quick.flow.yaml:3 shortcut-pulls This shortcut pulls in `sign-in`, the flow it stands in for, through `from:` or `use:`.',
    ],
  )
})

test('a shortcut that ends elsewhere on a platform, or does not save a value of its flow', () => {
  const ends = `  - on: api
    call: { method: POST, path: /test/session }
    save: { token: { json: token } }
  - on: mobile
    screen: home
    open: /enter
  - on: mobile
    screen: pin
    only: [web]
`
  assert.deepEqual(
    check(plainConfig, { 'sign-in': signInFlow, quick: shortcutFlow('quick', ends) }),
    [
      'quick.flow.yaml:3 shortcut-screen On web, this shortcut ends on `mobile/pin` and `sign-in` on `mobile/home`; it must end where `sign-in` ends.',
    ],
  )
  const unsaved = `  - on: mobile
    screen: home
    open: /enter
`
  assert.deepEqual(
    check(plainConfig, { 'sign-in': signInFlow, quick: shortcutFlow('quick', unsaved) }),
    [
      'quick.flow.yaml:3 shortcut-value The flow `sign-in` saves `token`, and this shortcut does not; the steps after a `use: sign-in` may read it.',
    ],
  )
})

// `needs:` (speed spec 3.2): values a flow reads from the flow that pulls it in.
const signIn = `name: sign-in
title: Sign in
needs: [account, pin]
steps:
  - on: api
    call: { method: POST, path: '/login/\${account}', body: { pin: '\${pin}' } }
    save: { token: { json: token } }
  - on: mobile
    screen: home
    open: /enter
`
const caller = (saves: string) => `name: app-sign-in
title: App sign-in
steps:
  - on: api
    call: { method: POST, path: /test/seed }
    save: { ${saves} }
  - use: sign-in
`

test('needs: count as saved in the flow alone; the flow that uses it must still save them', () => {
  assert.deepEqual(
    check(plainConfig, {
      'sign-in': signIn,
      'app-sign-in': caller('account: { json: c }, pin: { json: p }'),
    }),
    [],
  )
  // Silent if wrong: a caller that forgets a value would pass validate and fail at run time.
  assert.deepEqual(
    check(plainConfig, { 'sign-in': signIn, 'app-sign-in': caller('account: { json: c }') }),
    [
      'sign-in.flow.yaml:6 value-before-save The value `pin` is used before any earlier step saves it.',
    ],
  )
})

test('needs: a shortcut needs only what its flow needs; a name no step reads is a warning', () => {
  const shortcut = (needs: string) => `name: sign-in-shortcut
title: Quick
shortcut: sign-in
needs: [${needs}]
steps:
  - on: api
    call: { method: POST, path: '/test/session/\${account}' }
    save: { token: { json: token } }
  - on: mobile
    screen: home
    open: '/enter?\${phone}'
`
  assert.deepEqual(
    check(plainConfig, { 'sign-in': signIn, 'sign-in-shortcut': shortcut('account, phone') }),
    [
      'sign-in-shortcut.flow.yaml:4 shortcut-needs This shortcut needs `phone`, which `sign-in` does not need: a flow that uses `sign-in` does not have to save it.',
    ],
  )
  assert.deepEqual(
    check(plainConfig, { 'sign-in': signIn, 'sign-in-shortcut': shortcut('account, pin, phone') }),
    [
      'sign-in-shortcut.flow.yaml:4 needs-unused No step reads `pin`, so the flow does not need it from the flow that pulls it in.',
      'sign-in-shortcut.flow.yaml:4 shortcut-needs This shortcut needs `phone`, which `sign-in` does not need: a flow that uses `sign-in` does not have to save it.',
    ],
  )
})

test('permissions: an unknown name is an error; notifications with iOS and a pulled-in flow are warnings', () => {
  assert.deepEqual(of('permissions-unknown'), [
    {
      line: 3,
      severity: 'error',
      code: 'schema-additionalProperties',
      message: 'Unknown key `bluetooth` in `permissions`.',
    },
  ])
  assert.deepEqual(of('permissions-base'), [
    {
      line: 3,
      severity: 'warning',
      code: 'permissions-notifications',
      message:
        'iOS simulators ignore `notifications`: Maestro cannot set it there, so the app gets what the simulator has.',
    },
    {
      line: 3,
      severity: 'warning',
      code: 'permissions-pulled',
      message:
        '`permissions-from` pulls this flow in through `from:` or `use:`; there its `permissions:` are ignored: the permissions of the flow given to `trazo run` apply.',
    },
  ])
  // The flow that is run sets them: nothing to say on it.
  assert.deepEqual(of('permissions-from'), [])
  assert.deepEqual(of('permissions-web'), [])
  // Silent if wrong: a site's browser context never gets them, and the flow would look covered.
  assert.deepEqual(of('permissions-site'), [
    {
      line: 3,
      severity: 'warning',
      code: 'permissions-no-app',
      message:
        'No step of this flow is on an app target, and only an app gets `permissions:`: here they do nothing.',
    },
  ])
})

test('longPress and swipe on an element parse; a swipe on an element needs its direction', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-gestures-'))
  try {
    writeFileSync(
      join(dir, 'flows.config.yaml'),
      'targets:\n  mobile: { kind: app, web: http://127.0.0.1:1 }\n',
    )
    mkdirSync(join(dir, 'flows'))
    writeFileSync(
      join(dir, 'flows', 'g.flow.yaml'),
      [
        'name: g',
        'title: g',
        'steps:',
        '  - on: mobile',
        '    screen: a',
        '    do:',
        '      - longPress: { id: row-1 }',
        '      - swipe: { on: Hello, direction: right }',
        '      - swipe: left',
        '      - swipe: { on: Hello }',
        '',
      ].join('\n'),
    )
    const c = loadConfig(join(dir, 'flows.config.yaml'))
    const { diagnostics } = loadFlows(c)
    assert.deepEqual(
      diagnostics.map((d) => [d.line, d.message]),
      [[10, 'Step 1, action 4, `swipe` is missing `direction`.']],
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('longPress with hold parses; hold needs on, on needs hold, and the selector goes in on', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-hold-'))
  try {
    writeFileSync(
      join(dir, 'flows.config.yaml'),
      'targets:\n  mobile: { kind: app, web: http://127.0.0.1:1 }\n',
    )
    mkdirSync(join(dir, 'flows'))
    writeFileSync(
      join(dir, 'flows', 'h.flow.yaml'),
      [
        'name: h',
        'title: h',
        'steps:',
        '  - on: mobile',
        '    screen: a',
        '    do:',
        '      - longPress: { on: { id: record }, hold: 1500 }',
        '      - longPress: { on: Record }',
        '      - longPress: { id: record, hold: 1500 }',
        '      - longPress: { on: Record, hold: 0 }',
        '',
      ].join('\n'),
    )
    const c = loadConfig(join(dir, 'flows.config.yaml'))
    const { diagnostics } = loadFlows(c)
    assert.deepEqual(
      diagnostics.map((d) => [d.line, d.message]),
      [
        [8, 'Step 1, action 2, `longPress` is missing `hold`.'],
        [9, 'Step 1, action 3, `longPress` is missing `on`.'],
        [
          9,
          'The key `id` in step 1, action 3, `longPress` is not allowed: with `hold`, the selector goes in `on`.',
        ],
        [10, 'Step 1, action 4, `longPress`, `hold` must be at least 1.'],
      ],
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('capture: false refuses what reads the screen after the step; visible and notVisible stay', () => {
  assert.deepEqual(
    of('capture-false').map((d) => [d.line, d.code, d.message]),
    [
      [
        16,
        'capture-key',
        '`screen:` needs the screen after the step, and a step with `capture: false` never reads it; put it on the step after.',
      ],
      [
        18,
        'capture-key',
        '`landmarks:` needs the screen after the step, and a step with `capture: false` never reads it; put it on the step after.',
      ],
      [
        19,
        'capture-key',
        '`mask:` needs the screen after the step, and a step with `capture: false` never reads it; put it on the step after.',
      ],
      [
        17,
        'capture-key',
        '`route:` needs the screen after the step, and a step with `capture: false` never reads it; put it on the step after.',
      ],
      [
        21,
        'capture-key',
        '`save:` needs the screen after the step, and a step with `capture: false` never reads it; put it on the step after.',
      ],
      [
        23,
        'capture-key',
        "`expect: status` reads the screen into the step's result; a step with `capture: false` takes `visible` and `notVisible` only.",
      ],
      [
        24,
        'capture-key',
        "`expect: text` reads the screen into the step's result; a step with `capture: false` takes `visible` and `notVisible` only.",
      ],
      [26, 'backend-key', '`capture:` does not work on `api`, a backend target.'],
    ],
  )
})

test('notify and tapNotification: phones only; Android needs the link; on iOS one right after the other', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-notify-'))
  try {
    writeFileSync(
      join(dir, 'flows.config.yaml'),
      [
        'targets:',
        '  mobile: { kind: app, ios: dev.example, android: dev.example, scheme: example, web: http://127.0.0.1:1 }',
        '  linked:',
        '    kind: app',
        '    ios: dev.example',
        '    android: dev.example',
        '    scheme: example',
        '    notificationLink: /test/notify?payload={payload}',
        '',
      ].join('\n'),
    )
    mkdirSync(join(dir, 'flows'))
    writeFileSync(
      join(dir, 'flows', 'n.flow.yaml'),
      [
        'name: n',
        'title: n',
        'steps:',
        '  - on: mobile',
        '    screen: a',
        '    do:',
        "      - notify: { payload: '{}', app: background }",
        '      - tapNotification: Hello',
        '  - on: mobile',
        '    only: [ios]',
        '    screen: b',
        '    do:',
        "      - notify: { payload: 'not json', app: closed }",
        '      - tap: Next',
        '      - tapNotification: Hello',
        '  - on: mobile',
        '    only: [android]',
        '    screen: c',
        '    do:',
        "      - notify: { payload: 'any text', app: closed }",
        '  - on: linked',
        '    only: [ios, android]',
        '    screen: d',
        '    do:',
        '      - notify: { payload: \'{"aps":{"alert":"Hi"}}\', app: background }',
        '      - tapNotification: Hi',
        '',
      ].join('\n'),
    )
    const c = loadConfig(join(dir, 'flows.config.yaml'))
    const { flows, diagnostics } = loadFlows(c)
    assert.deepEqual(diagnostics, [])
    const phones: ProviderCaps = {
      ...maestro,
      actions: [...maestro.actions, 'notify', 'tapNotification'],
    }
    const got = validate(c, flows, { ios: phones, android: phones, web: playwright })
    assert.deepEqual(
      got.map((d) => [d.line, d.code, d.message]),
      [
        [
          7,
          'action',
          '`notify` is not supported by the `playwright` provider (web); limit the step with `only:`.',
        ],
        [
          8,
          'action',
          '`tapNotification` is not supported by the `playwright` provider (web); limit the step with `only:`.',
        ],
        [
          7,
          'notify-link',
          "On Android `notify` opens the app's `notificationLink` through its `scheme`, and the target `mobile` has no `notificationLink`; add it, or limit the step with `only: [ios]`.",
        ],
        [
          13,
          'notify-tap',
          'On iOS a notification shows as a banner for about 5 s, and only a tap right after the push reaches it: put `tapNotification` right after this `notify`, in the same `do:`.',
        ],
        [
          13,
          'notify-payload',
          'On iOS the payload goes to `xcrun simctl push`, which takes a JSON object (the APNs body); this one is not.',
        ],
        [
          15,
          'notify-tap',
          'On iOS `tapNotification` taps the place of the banner of a notification just delivered, so it comes right after a `notify` in the same `do:`.',
        ],
        [
          20,
          'notify-link',
          "On Android `notify` opens the app's `notificationLink` through its `scheme`, and the target `mobile` has no `notificationLink`; add it, or limit the step with `only: [ios]`.",
        ],
      ],
    )
    // The link must carry the payload, and only an app has one.
    const configErrors = (target: string) => {
      writeFileSync(join(dir, 'flows.config.yaml'), `targets:\n  t: ${target}\n`)
      try {
        loadConfig(join(dir, 'flows.config.yaml'))
        return []
      } catch (e) {
        return (e as { diagnostics: Diagnostic[] }).diagnostics.map((d) => [d.code, d.message])
      }
    }
    assert.deepEqual(
      configErrors('{ kind: app, scheme: example, notificationLink: /test/notify }'),
      [
        [
          'schema-pattern',
          'Target `t`, `notificationLink` is not valid: a `notificationLink` is a path of the app with `{payload}` in it, such as `/test/notify?payload={payload}`.',
        ],
      ],
    )
    assert.deepEqual(
      configErrors("{ kind: site, url: 'http://127.0.0.1:1', notificationLink: '/n?p={payload}' }"),
      [['notification-link-kind', '`notificationLink:` is for app targets, and `t` is a site.']],
    )
    // The reset link (speed 3.7) is a path of an app with a scheme.
    assert.deepEqual(configErrors('{ kind: app, scheme: example, resetLink: /test/reset }'), [])
    assert.deepEqual(configErrors('{ kind: app, resetLink: /test/reset }'), [
      [
        'reset-link-scheme',
        'The reset link opens the app through its `scheme`, and `t` has none; add it.',
      ],
    ])
    assert.deepEqual(configErrors('{ kind: app, scheme: example, resetLink: test/reset }'), [
      [
        'schema-pattern',
        'Target `t`, `resetLink` is not valid: a `resetLink` is a path of the app, such as `/test/reset`.',
      ],
    ])
    assert.deepEqual(
      configErrors("{ kind: site, url: 'http://127.0.0.1:1', resetLink: /test/reset }"),
      [['reset-link-kind', '`resetLink:` is for app targets, and `t` is a site.']],
    )
    // With environments, the target each one runs: the scheme may come from it, and a link it adds needs one.
    const envs = (dev: string, prod: string) =>
      configErrors(
        `{ kind: app, resetLink: /test/reset }\nenvironments:\n  dev:\n    default: true\n    targets:\n      t: ${dev}\n  prod:\n    targets:\n      t: ${prod}`,
      )
    assert.deepEqual(envs('{ scheme: dev }', '{ scheme: prod }'), [])
    assert.deepEqual(envs('{ scheme: dev }', '{ build: { ios: a.app } }'), [
      [
        'reset-link-scheme',
        'The reset link opens the app through its `scheme`, and `t` has none in the environment `prod`; add it.',
      ],
    ])
    assert.deepEqual(
      configErrors(
        '{ kind: app }\nenvironments:\n  dev:\n    default: true\n    targets:\n      t: { resetLink: /test/reset }',
      ),
      [
        [
          'reset-link-scheme',
          'The reset link opens the app through its `scheme`, and `t` has none in the environment `dev`; add it.',
        ],
      ],
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

/** A project in a temp folder: the config's lines and its flows (file name → lines); its diagnostics. */
function checkProject(configLines: string[], flows: Record<string, string[]>) {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-project-'))
  try {
    writeFileSync(join(dir, 'flows.config.yaml'), `${configLines.join('\n')}\n`)
    mkdirSync(join(dir, 'flows'))
    for (const [name, lines] of Object.entries(flows))
      writeFileSync(join(dir, 'flows', `${name}.flow.yaml`), `${lines.join('\n')}\n`)
    const c = loadConfig(join(dir, 'flows.config.yaml'))
    const l = loadFlows(c)
    const caps: ProviderCaps = { ...playwright, actions: [...playwright.actions, 'upload'] }
    return [...l.diagnostics, ...validate(c, l.flows, { ios: caps, android: caps, web: caps })]
      .map((d) => ({
        file: basename(d.file),
        line: d.line,
        severity: d.severity,
        code: d.code,
        message: d.message,
      }))
      .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const app = [
  'targets:',
  '  mobile: { kind: app, web: http://127.0.0.1:1 }',
  '  site: { kind: site, url: http://127.0.0.1:2 }',
]

test('fontScale: a number from 0.8 to 3.2; a pulled-in flow and one with no app step are told it does nothing', () => {
  const flow = (name: string, head: string, on = 'mobile', screen = 'a') => [
    `name: ${name}`,
    `title: ${name}`,
    head,
    'steps:',
    `  - on: ${on}`,
    `    screen: ${screen}`,
  ]
  const d = checkProject(app, {
    large: flow('large', 'fontScale: 1.5'),
    huge: flow('huge', 'fontScale: 5'),
    words: flow('words', 'fontScale: big'),
    pulled: flow('pulled', 'fontScale: 2'),
    puller: flow('puller', 'from: pulled@a', 'mobile', 'b'),
    site: flow('site', 'fontScale: 1.3', 'site'),
  })
  assert.deepEqual(
    d.map((x) => [x.file, x.line, x.severity, x.code]),
    [
      ['huge.flow.yaml', 3, 'error', 'schema-maximum'],
      ['pulled.flow.yaml', 3, 'warning', 'font-scale-pulled'],
      ['site.flow.yaml', 3, 'warning', 'font-scale-no-app'],
      ['words.flow.yaml', 3, 'error', 'schema-type'],
    ],
  )
  assert.equal(
    d.find((x) => x.code === 'font-scale-pulled')?.message,
    '`puller` pulls this flow in through `from:` or `use:`; there its `fontScale:` is ignored: the text size of the flow given to `trazo run` applies.',
  )
})

// Silent if wrong: a large file kept out of the repo refused by validate, so the run never starts.
test('upload.file: next to the config, absolute or from the home folder; only a missing file in the repo is an error', () => {
  const outside = mkdtempSync(join(tmpdir(), 'trazo-big-'))
  try {
    writeFileSync(join(outside, 'photo-50mp.jpg'), 'synthetic')
    const up = (file: string) => `      - upload: { into: { id: add }, file: '${file}' }`
    const d = checkProject(app, {
      f: [
        'name: f',
        'title: f',
        'steps:',
        '  - on: mobile',
        '    screen: a',
        '    do:',
        up(join(outside, 'photo-50mp.jpg')),
        up(join(outside, 'missing.pdf')),
        up('~/trazo-never-there-3f9a/big.pdf'),
        up('fixtures/nope.png'),
        // biome-ignore lint/suspicious/noTemplateCurlyInString: a flow's value, filled at run time.
        up('${bigFiles}/big.pdf'),
      ],
    })
    assert.deepEqual(
      d.filter((x) => x.code.startsWith('upload')).map((x) => [x.line, x.severity, x.code]),
      [
        [8, 'warning', 'upload-file-outside'],
        [9, 'warning', 'upload-file-outside'],
        [10, 'error', 'upload-file'],
      ],
    )
    assert.equal(
      d.find((x) => x.line === 9)?.message,
      `The file \`~/trazo-never-there-3f9a/big.pdf\` to upload is not there yet (${join(homedir(), 'trazo-never-there-3f9a/big.pdf')}). A file kept outside the repo must be made before this step runs: by hand, or in a backend step before it (\`run:\`).`,
    )
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
  assert.equal(uploadPath('/repo/e2e', 'fixtures/a.png'), '/repo/e2e/fixtures/a.png')
  assert.equal(uploadPath('/repo/e2e', '/cache/a.png'), '/cache/a.png')
  assert.equal(uploadPath('/repo/e2e', '~/cache/a.png'), join(homedir(), 'cache/a.png'))
})

test('drop, restart and link: drop is the web only and checks its file; link on a phone needs the scheme', () => {
  const web: ProviderCaps = {
    ...playwright,
    actions: [...playwright.actions, 'drop', 'restart', 'link'],
  }
  const phones: ProviderCaps = { ...maestro, actions: [...maestro.actions, 'restart', 'link'] }
  const dir = mkdtempSync(join(tmpdir(), 'trazo-drop-'))
  try {
    writeFileSync(
      join(dir, 'flows.config.yaml'),
      'targets:\n  mobile: { kind: app, ios: dev.example, android: dev.example, web: http://127.0.0.1:1 }\n',
    )
    mkdirSync(join(dir, 'flows'))
    writeFileSync(join(dir, 'note.pdf'), 'synthetic')
    writeFileSync(
      join(dir, 'flows', 'd.flow.yaml'),
      [
        'name: d',
        'title: d',
        'steps:',
        '  - on: mobile',
        '    only: [web]',
        '    screen: chat',
        '    do:',
        '      - drop: { on: { id: chat }, file: note.pdf }',
        '      - drop: { on: Messages, file: missing.pdf }',
        '  - on: mobile',
        '    screen: chat-dropped',
        '    do:',
        '      - drop: { on: { id: chat }, file: note.pdf }',
        '  - on: mobile',
        '    screen: home',
        '    do:',
        '      - restart: true',
        '      - link: { path: /requests/1, app: closed }',
        '  - on: mobile',
        '    only: [web]',
        '    screen: request',
        '    do:',
        '      - link: { path: /requests/1, app: closed }',
        '',
      ].join('\n'),
    )
    const c = loadConfig(join(dir, 'flows.config.yaml'))
    const { flows, diagnostics } = loadFlows(c)
    assert.deepEqual(diagnostics, [])
    const got = validate(c, flows, { ios: phones, android: phones, web })
    assert.deepEqual(
      got.map((d) => [d.line, d.severity, d.code, d.message]),
      [
        [
          9,
          'error',
          'upload-file',
          'The file `missing.pdf` to drop does not exist next to the config.',
        ],
        [
          13,
          'error',
          'action',
          '`drop` is not supported by the `maestro` provider (ios, android); limit the step with `only:`.',
        ],
        [
          18,
          'error',
          'link-scheme',
          'On a phone `link` opens the app through its `scheme`, and the target `mobile` has none; add it, or limit the step with `only: [web]`.',
        ],
      ],
    )
    // The shape: `app` is `closed` only, `restart` is `true` only, and `drop` needs both keys.
    writeFileSync(
      join(dir, 'flows', 'd.flow.yaml'),
      [
        'name: d',
        'title: d',
        'steps:',
        '  - on: mobile',
        '    only: [web]',
        '    screen: chat',
        '    do:',
        '      - link: { path: /requests/1, app: background }',
        '      - restart: false',
        '      - drop: { on: { id: chat } }',
        '',
      ].join('\n'),
    )
    const bad = loadFlows(loadConfig(join(dir, 'flows.config.yaml'))).diagnostics
    assert.deepEqual(
      bad.map((d) => d.line),
      [8, 9, 10],
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
