// `run()` with a fake provider and a fake store: no device, no browser. One case per rule,
// and two errors that used to pass.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import {
  applyEnvironment,
  type Flow,
  loadConfig,
  loadFlows,
  type ResolvedStep,
} from '@trazo/format'
import type { ElementNode, Provider, Session } from '@trazo/provider-api'
import {
  allowedOn,
  type FlowOutcome,
  phoneTextOnly,
  relaunchAfter,
  run,
  type StepRecord,
  type StoreWriter,
} from '../src/run.ts'

const root = mkdtempSync(join(tmpdir(), 'trazo-run-'))
after(() => rmSync(root, { recursive: true, force: true }))

const step = (screen: string | undefined, extra = '') =>
  `  - on: mobile\n${screen ? `    screen: ${screen}\n` : ''}    do:\n      - tap: Next\n${extra}`

/**
 * A project with one app target and these flows (name → YAML steps). `head` adds lines to a
 * flow's top, by name (`permissions: …`).
 */
function project(
  flows: Record<string, string[]>,
  head: Record<string, string> = {},
  /** More lines for the `mobile` target (`deepLinkGuard: true`, …). */
  target = '',
) {
  const dir = mkdtempSync(join(root, 'p-'))
  writeFileSync(
    join(dir, 'flows.config.yaml'),
    `flows: flows\nstore: .trazo\ntargets:\n  mobile:\n    kind: app\n    web: http://127.0.0.1:1\n${target}`,
  )
  mkdirSync(join(dir, 'flows'))
  for (const [name, steps] of Object.entries(flows))
    writeFileSync(
      join(dir, 'flows', `${name}.flow.yaml`),
      `name: ${name}\ntitle: ${name}\n${head[name] ?? ''}steps:\n  - on: mobile\n    screen: start\n${steps.join('')}`,
    )
  return loadConfig(join(dir, 'flows.config.yaml'))
}

type Behavior =
  | 'scrolls'
  | 'stay'
  | 'fail'
  | 'tree-throws'
  | 'shot-throws'
  | 'slides'
  | 'never-still'
  | 'loads'
  | 'caveat'

/**
 * A session whose screen is the text of the last named step. `behave` says what a step does
 * instead, by `flow:index`: stay on the screen, fail, or break the tree read or the screenshot.
 * `calls` hears every session call in order: `relaunch <its argument>`, `step f:i`, `tree`,
 * `screenshot`, `read`.
 */
function fakeProvider(behave: Record<string, Behavior> = {}, calls: string[] = []) {
  let screen = ''
  let broken: Behavior | undefined
  // 'slides': the screen is still sliding in for the next reads (its x goes 30, 20, 10, 0).
  // 'never-still': it moves on every read.
  // 'loads': a list arrives 60 ms after the step, as a web page's fetch does; a read is instant.
  let moving = 0
  let loadsAt = 0
  let forever = false
  let scrolls = false
  let x = 0
  const tree = (): ElementNode => {
    if (forever) x += 1
    else x = moving > 0 ? moving-- * 10 : 0
    const list: ElementNode[] =
      loadsAt && Date.now() >= loadsAt
        ? [{ role: 'text', text: 'list', bounds: [0, 20, 100, 10], children: [] }]
        : []
    return {
      role: 'group',
      bounds: [0, 0, 100, 100],
      children: [{ role: 'text', text: screen, bounds: [x, 0, 100, 10], children: [] }, ...list],
    }
  }
  const session: Session = {
    profile: 'web-390',
    async relaunch(start) {
      calls.push(`relaunch ${JSON.stringify(start ?? null)}`)
      screen = ''
    },
    async step(s: ResolvedStep) {
      calls.push(`step ${s.flow}:${s.index}`)
      const b = behave[`${s.flow}:${s.index}`]
      broken = b === 'tree-throws' || b === 'shot-throws' ? b : undefined
      if (b === 'fail') return { ok: false, error: 'Next is not on the screen.', ms: 1 }
      // 'scrolls': the same tree, and the session says that it scrolled.
      scrolls = b === 'scrolls'
      if (b !== 'stay' && !scrolls && s.screen !== undefined) screen = s.screen
      moving = b === 'slides' ? 3 : 0
      forever = b === 'never-still'
      loadsAt = b === 'loads' ? Date.now() + 60 : 0
      // 'caveat': the step did something it could not check (a banner tapped by its place).
      if (b === 'caveat')
        return { ok: true, ms: 1, caveat: 'The notification may not have been shown.' }
      return { ok: true, ms: 1 }
    },
    async screenshot() {
      calls.push('screenshot')
      if (broken === 'shot-throws') throw new Error('the device went away')
      return new Uint8Array([x])
    },
    async tree() {
      calls.push('tree')
      if (broken === 'tree-throws') throw new Error('inspect_screen timed out')
      return tree()
    },
    async scrolled() {
      return scrolls
    },
    async read() {
      calls.push('read')
      return ''
    },
    replay() {
      return undefined
    },
    async stop() {},
  }
  const provider: Provider = {
    missing: async () => [],
    async info() {
      return { name: 'fake', version: '1', platforms: ['web'], actions: [], selectors: ['text'] }
    },
    async start() {
      return session
    },
  }
  return { playwright: provider }
}

/** The store in memory. `throwOn` makes `addStep` throw once, for the step with that index. */
function fakeStore(throwOn?: number) {
  const puts: Uint8Array[] = []
  const runs = new Map<string, { result?: FlowOutcome }>()
  const flowRuns: { name: string; result?: FlowOutcome }[] = []
  const steps: (StepRecord & { flowRun: number })[] = []
  let thrown = false
  const store: StoreWriter = {
    dir: join(root, 'store'),
    put: (bytes: Uint8Array) => {
      puts.push(bytes)
      return 'f'.repeat(64)
    },
    putImage: async (png: Uint8Array) => {
      puts.push(png)
      return 'f'.repeat(64)
    },
    createRun: (r) => void runs.set(r.id, {}),
    addCommit() {},
    addFlowRun(_run, f) {
      flowRuns.push({ name: f.name })
      return flowRuns.length - 1
    },
    addStep(flowRun, s) {
      if (s.index === throwOn && !thrown) {
        thrown = true
        throw new Error('database is locked')
      }
      steps.push({ ...s, flowRun })
    },
    finishFlowRun(id, result) {
      const f = flowRuns[id]
      if (f) f.result = result
    },
    finishRun(id, result) {
      const r = runs.get(id)
      if (r) r.result = result
    },
  }
  return { store, runs, flowRuns, steps, puts }
}

const quick = { platform: 'web' as const, arrivalMs: 300 }
const brief = (steps: StepRecord[]) =>
  steps.map((s) => `${s.index} ${s.screen ?? '-'} ${s.result}${s.error ? `: ${s.error}` : ''}`)

test('arrival: a named step that leaves the screen as it was fails', async () => {
  const config = project({ f: [step('form'), step('done')] })
  const { store, steps } = fakeStore()
  const r = await run({
    ...quick,
    config,
    flows: ['f'],
    providers: fakeProvider({ 'f:3': 'stay' }),
    store,
  })
  assert.equal(r.result, 'failed')
  assert.deepEqual(brief(steps), [
    '1 start ok',
    '2 form ok',
    '3 done failed: The screen did not change after this step; a tap may have landed on something else.',
  ])
})

test('arrival: a screen that reads the same has changed when the session says it scrolled', async () => {
  const config = project({ f: [step('list'), step('below')] })
  const { store, steps } = fakeStore()
  const providers = fakeProvider({ 'f:3': 'scrolls' })
  const r = await run({ ...quick, config, flows: ['f'], providers, store })
  assert.equal(r.result, 'ok')
  assert.deepEqual(brief(steps), ['1 start ok', '2 list ok', '3 below ok'])
})

test('arrival: a landmark that is not on the screen fails the step', async () => {
  const config = project({ f: [step('form', '    landmarks: [Sign in]\n')] })
  const { store, steps } = fakeStore()
  await run({ ...quick, config, flows: ['f'], providers: fakeProvider(), store })
  assert.deepEqual(brief(steps), [
    '1 start ok',
    '2 form failed: Landed on the wrong screen: "Sign in" is missing.',
  ])
})

test('arrival: a landmark the app cannot see (a system question) passes when the device shows it', async () => {
  const config = project({
    f: [step('form', "    landmarks: ['Don’t Allow']\n"), step('done')],
  })
  const { store, steps } = fakeStore()
  const providers = fakeProvider({ 'f:3': 'stay' })
  const started = await providers.playwright.start({} as never)
  const seen: ElementNode = {
    role: 'group',
    bounds: [0, 0, 100, 100],
    children: [{ role: 'button', text: 'Don’t Allow', bounds: [0, 0, 50, 10], children: [] }],
  }
  let looks = 0
  started.deviceTree = async () => {
    looks++
    return seen
  }
  await run({ ...quick, config, flows: ['f'], providers, store })
  assert.equal(looks, 1, 'only for the step with landmarks')
  assert.deepEqual(brief(steps), [
    '1 start ok',
    '2 form ok',
    // No landmarks: the device's screen proves nothing, so an unchanged screen still fails.
    '3 done failed: The screen did not change after this step; a tap may have landed on something else.',
  ])
})

test("a provider's caveat goes with the runner's own failure of the step", async () => {
  const config = project({ f: [step('form', '    landmarks: [Sign in]\n')] })
  const { store, steps } = fakeStore()
  await run({ ...quick, config, flows: ['f'], providers: fakeProvider({ 'f:2': 'caveat' }), store })
  assert.deepEqual(brief(steps), [
    '1 start ok',
    '2 form failed: Landed on the wrong screen: "Sign in" is missing. The notification may not have been shown.',
  ])
})

test('the baseline is the last named step, not an unnamed one in between', async () => {
  // start → form → an unnamed step (an `only:` upload, say) → done, whose tap does nothing.
  const config = project({ f: [step('form'), step(undefined), step('done')] })
  const { store, steps } = fakeStore()
  await run({
    ...quick,
    config,
    flows: ['f'],
    providers: fakeProvider({ 'f:3': 'stay', 'f:4': 'stay' }),
    store,
  })
  assert.deepEqual(brief(steps), [
    '1 start ok',
    '2 form ok',
    '3 - ok',
    '4 done failed: The screen did not change after this step; a tap may have landed on something else.',
  ])
})

test('a failure before --from is kept and shown, and later steps are not run', async () => {
  const config = project({ f: [step('form'), step('review'), step('done')] })
  const { store, steps, flowRuns } = fakeStore()
  const shown: StepRecord[] = []
  const r = await run({
    ...quick,
    config,
    flows: ['f'],
    from: 3,
    providers: fakeProvider({ 'f:2': 'fail' }),
    store,
    onStep: (s) => shown.push(s),
  })
  const want = ['2 form failed: Next is not on the screen.', '3 review not-run', '4 done not-run']
  assert.deepEqual(brief(steps), want)
  assert.deepEqual(brief(shown), want)
  assert.equal(r.result, 'failed')
  assert.equal(flowRuns[0]?.result, 'failed')
})

test('flow and run results: one failed flow fails the run, the others keep their own', async () => {
  const config = project({ good: [step('form')], bad: [step('form'), step('done')] })
  const { store, runs, flowRuns } = fakeStore()
  const r = await run({
    ...quick,
    config,
    flows: ['good', 'bad'],
    providers: fakeProvider({ 'bad:2': 'fail' }),
    store,
  })
  assert.deepEqual(
    r.flows.map((f) => [f.name, f.result, f.steps.map((s) => s.result).join(',')]),
    [
      ['good', 'ok', 'ok,ok'],
      ['bad', 'failed', 'ok,failed,not-run'],
    ],
  )
  assert.equal(r.result, 'failed')
  assert.deepEqual(
    flowRuns.map((f) => f.result),
    ['ok', 'failed'],
  )
  assert.equal(runs.get(r.runId)?.result, 'failed')
})

test('a flow none of whose own steps runs on the platform is skipped, not passed', async () => {
  const config = project({ base: [step('form')] })
  writeFileSync(
    join(config.dir, 'flows', 'phone.flow.yaml'),
    'name: phone\ntitle: phone\nfrom: base@form\nsteps:\n  - on: mobile\n    screen: picker\n    only: [ios, android]\n    do:\n      - tap: Next\n',
  )
  const reloaded = loadConfig(join(config.dir, 'flows.config.yaml'))
  const { store, flowRuns } = fakeStore()
  const r = await run({
    ...quick,
    config: reloaded,
    flows: ['base', 'phone'],
    providers: fakeProvider(),
    store,
  })
  assert.deepEqual(
    r.flows.map((f) => [f.name, f.result]),
    [['base', 'ok']],
  )
  assert.deepEqual(r.skipped, [{ name: 'phone', reason: 'none of its own steps runs on web' }])
  assert.deepEqual(
    flowRuns.map((f) => f.name),
    ['base'],
  )
  assert.equal(r.result, 'ok')
  assert.match(
    readFileSync(join(r.runDir, 'run.log'), 'utf8'),
    /flow phone: skipped, none of its own steps runs on web/,
  )
})

test('a run that throws partway is failed, with the error on its flow and step', async () => {
  const config = project({ f: [step('form'), step('done')] })
  const { store, runs, flowRuns, steps } = fakeStore(2) // writing step 2 fails once
  const r = await run({ ...quick, config, flows: ['f'], providers: fakeProvider(), store })
  assert.equal(r.result, 'failed')
  assert.equal(r.error, 'database is locked')
  assert.equal(runs.get(r.runId)?.result, 'failed')
  assert.equal(flowRuns[0]?.result, 'failed')
  assert.deepEqual(brief(steps), [
    '1 start ok',
    '2 form failed: The run stopped here: database is locked',
  ])
  assert.deepEqual(
    r.flows.map((f) => [f.name, f.result]),
    [['f', 'failed']],
  )
})

test('a screen that cannot be read or saved fails its step', async () => {
  const config = project({ f: [step('form')], g: [step('form')] })
  const tree = fakeStore()
  await run({
    ...quick,
    config,
    flows: ['f'],
    providers: fakeProvider({ 'f:2': 'tree-throws' }),
    store: tree.store,
  })
  assert.deepEqual(brief(tree.steps), [
    '1 start ok',
    '2 form failed: The screen could not be read to check it: inspect_screen timed out',
  ])
  const shot = fakeStore()
  const r = await run({
    ...quick,
    config,
    flows: ['g'],
    providers: fakeProvider({ 'g:2': 'shot-throws' }),
    store: shot.store,
  })
  assert.equal(r.result, 'failed')
  assert.deepEqual(brief(shot.steps), [
    '1 start ok',
    '2 form failed: The screenshot or element tree could not be saved: the device went away',
  ])
})

test('a capture waits for the screen to stand still, and gives up on one that never does', async () => {
  const config = project({ f: [step('form'), step('done')] })
  const sliding = fakeStore()
  const r = await run({
    ...quick,
    config,
    flows: ['f'],
    providers: fakeProvider({ 'f:3': 'slides' }),
    store: sliding.store,
  })
  assert.equal(r.result, 'ok')
  // The last capture is step 3's: its screenshot and its tree are of the screen at rest (x 0).
  const [png, json] = sliding.puts.slice(-2)
  assert.deepEqual([...(png ?? [])], [0])
  const settled = JSON.parse(new TextDecoder().decode(json)) as ElementNode
  assert.equal(settled.children[0]?.bounds?.[0], 0)

  const restless = fakeStore()
  const started = Date.now()
  const r2 = await run({
    ...quick,
    settleMs: 400,
    config,
    flows: ['f'],
    providers: fakeProvider({ 'f:3': 'never-still' }),
    store: restless.store,
  })
  assert.equal(r2.result, 'ok')
  assert.ok(Date.now() - started < 3000, 'a screen that never stands still does not hold the run')
})

test('settle: quick still keeps two reads a pause apart when a read is instant (a list that loads after the screen)', async () => {
  const config = project({ f: [step('form')] })
  const { store, puts } = fakeStore()
  const r = await run({
    ...quick,
    config,
    flows: ['f'],
    providers: fakeProvider({ 'f:2': 'loads' }),
    store,
    speed: {
      name: 'fast',
      shortcuts: 'once',
      animations: 'off',
      settle: 'quick',
      start: 'relaunch',
      drive: 'maestro',
      stillShots: 'changed',
      captureSave: 'background',
    },
  })
  assert.equal(r.result, 'ok')
  const settled = JSON.parse(new TextDecoder().decode(puts.at(-1))) as ElementNode
  assert.deepEqual(
    settled.children.map((c) => c.text),
    ['form', 'list'],
    'two reads made back to back called the screen still before its list arrived',
  )
})

/** A project with environments: `local` (the default), `staging`, `branch` (every flow) and `live` (protected). */
function envProject(flows: Record<string, string>) {
  const dir = mkdtempSync(join(root, 'e-'))
  writeFileSync(
    join(dir, 'flows.config.yaml'),
    `store: .trazo
targets:
  mobile: { kind: app, web: http://127.0.0.1:1 }
environments:
  local: { default: true }
  staging: { values: { pin: { fromEnv: TRAZO_TEST_PIN } } }
  branch: { allFlows: true }
  live: { protected: true }
`,
  )
  mkdirSync(join(dir, 'flows'))
  for (const [name, yaml] of Object.entries(flows))
    writeFileSync(join(dir, 'flows', `${name}.flow.yaml`), yaml)
  return loadConfig(join(dir, 'flows.config.yaml'))
}

const flowYaml = (name: string, envs: string, steps = step('start')) =>
  `name: ${name}\ntitle: ${name}\n${envs}steps:\n${steps}`

test('a flow runs on the default environment, and on another only when it lists it', () => {
  const config = envProject({})
  const flow = (environments?: string[]) =>
    ({ name: 'f', environments, steps: [] }) as unknown as Parameters<typeof allowedOn>[0]
  // No `environments:`: only the default.
  assert.equal(allowedOn(flow(), 'local', config), undefined)
  assert.equal(
    allowedOn(flow(), 'staging', config),
    'The flow `f` does not list `staging` in `environments:`; it runs only on `local`.',
  )
  assert.equal(allowedOn(flow(['staging']), 'staging', config), undefined)
  // A protected one: only when the flow lists it (and the command line names it: it is never the default).
  assert.match(allowedOn(flow(['staging']), 'live', config) ?? '', /does not list `live`/)
  assert.equal(allowedOn(flow(['live']), 'live', config), undefined)
  assert.equal(allowedOn(flow(), 'nowhere', config), 'There is no environment named `nowhere`.')
  // A config without environments: nothing to check.
  assert.equal(allowedOn(flow(), undefined, project({})), undefined)
})

test('an environment with allFlows takes every flow without it listing it', () => {
  const config = envProject({})
  const flow = (environments?: string[]) =>
    ({ name: 'f', environments, steps: [] }) as unknown as Parameters<typeof allowedOn>[0]
  assert.equal(allowedOn(flow(), 'branch', config), undefined)
  assert.equal(allowedOn(flow(['staging']), 'branch', config), undefined)
  // The others keep their rule.
  assert.match(allowedOn(flow(), 'staging', config) ?? '', /does not list `staging`/)
  assert.match(allowedOn(flow(), 'live', config) ?? '', /does not list `live`/)
})

test('a flow pulled in by `from:` or `use:` must list the environment too', () => {
  const config = envProject({})
  type F = Parameters<typeof allowedOn>[0]
  const f = (name: string, environments: string[] | undefined, more: object = {}) =>
    ({ name, environments, steps: [], ...more }) as unknown as F
  const signin = f('signin', undefined)
  const helper = f('helper', ['live'])
  const flows = new Map<string, F>([
    ['signin', signin],
    ['helper', helper],
  ])
  // `x` lists `live` and starts where `signin` (which does not) ends: refused, naming `signin`.
  const x = f('x', ['live'], { from: { flow: 'signin', screen: 'home' } })
  assert.equal(
    allowedOn(x, 'live', config, flows),
    'The flow `signin` (pulled in by `x` through `from:`) does not list `live` in `environments:`; it runs only on `local`.',
  )
  // Through `use:`, and one level further down.
  const y = f('y', ['live'], { steps: [{ use: 'helper' }] })
  assert.equal(allowedOn(y, 'live', config, flows), undefined)
  const deep = f('helper', ['live'], { steps: [{ use: 'signin' }] })
  flows.set('helper', deep)
  assert.match(
    allowedOn(y, 'live', config, flows) ?? '',
    /The flow `signin` \(pulled in by `helper` through `use:`\)/,
  )
  // On the default environment nothing is checked.
  assert.equal(allowedOn(x, 'local', config, flows), undefined)
})

test('a run on an environment the flow does not list stops before anything starts', async () => {
  const config = envProject({ f: flowYaml('f', '') })
  const { store, runs } = fakeStore()
  await assert.rejects(
    run({ ...quick, config, env: 'staging', flows: ['f'], providers: fakeProvider(), store }),
    /does not list `staging`/,
  )
  assert.equal(runs.size, 0)
})

test('a secret leaves no trace in the run log, the replay file, errors or the stored tree', async () => {
  const secret = 'pin-7d3f9a2c'
  const config = envProject({
    f: flowYaml(
      'f',
      'environments: [staging]\n',
      `${step('start')}  - on: mobile\n    screen: pin\n    do:\n      - type: { into: PIN, text: "\${pin}" }\n`,
    ),
  })
  const applied = applyEnvironment(config, 'staging', (k) =>
    k === 'TRAZO_TEST_PIN' ? secret : undefined,
  )
  // A provider that shows what it typed in the tree, fails echoing it, and replays the steps as JSON.
  const base = fakeProvider().playwright
  const typed: string[] = []
  const provider: Provider = {
    missing: async () => [],
    info: () => base.info(),
    async start(target, platform, o) {
      const s = await base.start(target, platform, o)
      return {
        ...s,
        profile: s.profile,
        relaunch: () => s.relaunch(),
        async step(st, values) {
          const r = await s.step(st, values)
          for (const a of st.do ?? [])
            if (typeof a === 'object' && 'type' in a) typed.push(a.type.text)
          if (st.index === 2) {
            o.log(`typed ${typed.join(',')}`)
            return {
              ok: false,
              error: `The field reads "${typed.join(',')}".`,
              ms: 1,
              url: `http://x/?p=${typed[0]}`,
            }
          }
          return r
        },
        async tree() {
          const t = await s.tree()
          return {
            ...t,
            children: [...t.children, { role: 'textbox', text: typed.join(','), children: [] }],
          }
        },
        screenshot: () => s.screenshot(),
        read: (sel) => s.read(sel),
        stop: () => s.stop(),
        replay: (flows) => ({ file: 'replay.json', content: JSON.stringify(flows) }),
      }
    },
  }
  const { store, steps, puts } = fakeStore()
  const r = await run({
    ...quick,
    config: applied.config,
    env: applied.env,
    values: applied.values,
    secrets: applied.secrets,
    flows: ['f'],
    providers: { playwright: provider },
    store,
  })
  assert.deepEqual(typed, [secret], 'the provider got the real value')
  assert.equal(r.result, 'failed')
  const runLog = readFileSync(join(r.runDir, 'run.log'), 'utf8')
  const replay = readFileSync(join(r.runDir, 'replay.json'), 'utf8')
  const json = JSON.stringify(steps)
  const trees = puts.map((p) => new TextDecoder().decode(p)).join('\n')
  for (const [what, text] of [
    ['run.log', runLog],
    ['replay', replay],
    ['steps', json],
    ['trees', trees],
  ] as const) {
    assert.ok(!text.includes(secret), `${what} holds the secret`)
    assert.ok(text.includes('<secret TRAZO_TEST_PIN>'), `${what} names the hidden secret`)
  }
  assert.match(runLog.split('\n')[0] ?? '', /environment staging$/)
  assert.equal(r.runDir.startsWith(join(config.dir, '.trazo', 'staging', 'runs')), true)
})

test("a step with no landmarks checks the accepted capture's; the flow's own win", async () => {
  const config = project({ f: [step('form'), step('done', '    landmarks: [done]\n')] })
  const { store, steps } = fakeStore()
  const asked: string[] = []
  const lines: string[] = []
  store.accepted = (target, screen, profile) => {
    asked.push(`${target}/${screen}/${profile}`)
    return { landmarks: ['Sign in'], run: 'r0' }
  }
  await run({
    ...quick,
    config,
    flows: ['f'],
    providers: fakeProvider(),
    store,
    log: (l) => lines.push(l),
  })
  assert.deepEqual(brief(steps), [
    '1 start failed: Landed on the wrong screen: "Sign in" is missing (a landmark from the capture accepted in run r0).',
    '2 form not-run',
    '3 done not-run',
  ])
  assert.deepEqual(asked, ['mobile/start/web-390'])
  assert.ok(
    lines.some((l) => l.includes('landmarks of mobile/start from the capture accepted in run r0')),
  )

  // The flow's own landmarks are checked, and the accepted capture is not asked.
  const second = fakeStore()
  second.store.accepted = () => {
    throw new Error('asked for a step that lists its own landmarks')
  }
  const only = project({ g: [step('done', '    landmarks: [done]\n')] })
  writeFileSync(
    join(only.dir, 'flows', 'g.flow.yaml'),
    'name: g\ntitle: g\nsteps:\n  - on: mobile\n    screen: done\n    landmarks: [done]\n',
  )
  await run({
    ...quick,
    config: loadConfig(only.file),
    flows: ['g'],
    providers: fakeProvider(),
    store: second.store,
  })
  assert.deepEqual(brief(second.steps), ['1 done ok'])
})

// Silent if wrong: a tap's client-side navigation lands after the step returns, so the
// step's URL names the page before and the route reads "Not visited".
test('the stored URL is read once the screen is still, not when the step returned', async () => {
  const config = project({ f: [step('sent')] })
  const base = fakeProvider().playwright
  const provider: Provider = {
    missing: async () => [],
    info: () => base.info(),
    async start(...a: Parameters<Provider['start']>) {
      const s = await base.start(...a)
      return {
        ...s,
        async step(st: ResolvedStep, v: Record<string, string>) {
          return { ...(await s.step(st, v)), url: 'http://127.0.0.1:1/requests/new/review' }
        },
        url: () => 'http://127.0.0.1:1/requests/1001/sent',
      }
    },
  }
  const { store, steps } = fakeStore()
  const r = await run({
    ...quick,
    config,
    flows: ['f'],
    providers: { playwright: provider },
    store,
  })
  assert.equal(r.result, 'ok')
  assert.equal(steps.at(-1)?.url, 'http://127.0.0.1:1/requests/1001/sent')
})

test('with `network.allow` the provider gets the list and the run sums what it blocked', async () => {
  const config = project({ f: [step('next')] })
  const plain = await run({
    ...quick,
    config,
    flows: ['f'],
    providers: fakeProvider(),
    store: fakeStore().store,
  })
  assert.equal(plain.blocked, undefined, 'without the key nothing changes')

  config.network = { allow: ['127.0.0.1'] }
  const base = fakeProvider().playwright
  let given: unknown
  const provider: Provider = {
    missing: async () => [],
    info: () => base.info(),
    async start(target, platform, o) {
      given = o.network
      const s = await base.start(target, platform, o)
      return { ...s, blocked: () => ({ 'example.test': 2, 'cdn.example.test': 1 }) }
    },
  }
  const r = await run({
    ...quick,
    config,
    flows: ['f'],
    providers: { playwright: provider },
    store: fakeStore().store,
  })
  assert.deepEqual(given, { allow: ['127.0.0.1'] })
  assert.deepEqual(r.blocked, { requests: 3, hosts: { 'example.test': 2, 'cdn.example.test': 1 } })
  // Nothing blocked is still said.
  const none = await run({
    ...quick,
    config,
    flows: ['f'],
    providers: fakeProvider(),
    store: fakeStore().store,
  })
  assert.deepEqual(none.blocked, { requests: 0, hosts: {} })
})

// Silent if wrong: with one shortcut state per flow instead of per run, `once` would sign in in
// full in every flow, and the run would pass as slow as before.
test('shortcuts once: the run signs in in full once, then through the shortcut; the profile is said and kept', async () => {
  const dir = mkdtempSync(join(root, 'p-'))
  writeFileSync(
    join(dir, 'flows.config.yaml'),
    'flows: flows\nstore: .trazo\ntargets:\n  mobile:\n    kind: app\n    web: http://127.0.0.1:1\n',
  )
  mkdirSync(join(dir, 'flows'))
  const files: Record<string, string> = {
    'sign-in': `steps:\n${step('welcome')}${step('home')}`,
    'sign-in-quick': `shortcut: sign-in\nsteps:\n${step('home')}`,
    pay: `steps:\n${step('cart')}  - use: sign-in\n${step('paid')}`,
    send: `steps:\n  - use: sign-in\n${step('sent')}`,
  }
  for (const [name, body] of Object.entries(files))
    writeFileSync(join(dir, 'flows', `${name}.flow.yaml`), `name: ${name}\ntitle: ${name}\n${body}`)
  const config = loadConfig(join(dir, 'flows.config.yaml'))
  const base = fakeProvider().playwright
  let given: unknown
  const provider: Provider = {
    missing: async () => [],
    info: () => base.info(),
    async start(target, platform, o) {
      given = o.speed
      return base.start(target, platform, o)
    },
  }
  const { store } = fakeStore()
  let speed: string | undefined
  store.createRun = (r) => {
    speed = r.speed
  }
  const speedProfile = {
    name: 'fast',
    shortcuts: 'once',
    animations: 'off',
    settle: 'quick',
    start: 'relaunch',
    drive: 'maestro',
    stillShots: 'changed',
    captureSave: 'background',
  } as const
  const r = await run({
    ...quick,
    config,
    flows: ['pay', 'send', 'pay'],
    providers: { playwright: provider },
    store,
    speed: speedProfile,
  })
  assert.equal(r.result, 'ok')
  assert.deepEqual(
    r.flows.map((f) => f.steps.map((s) => `${s.flow}:${s.screen}`).join(' ')),
    [
      'pay:cart sign-in:welcome sign-in:home pay:paid',
      'sign-in-quick:home send:sent',
      'pay:cart sign-in-quick:home pay:paid',
    ],
  )
  assert.deepEqual(r.speed, speedProfile)
  assert.equal(speed, 'fast')
  assert.deepEqual(given, {
    animations: 'off',
    settle: 'quick',
    drive: 'maestro',
    stillShots: 'changed',
  })
  const log = readFileSync(join(r.runDir, 'run.log'), 'utf8')
  assert.match(
    log.split('\n')[0] ?? '',
    /speed fast: shortcuts once, animations off, settle quick, start relaunch, drive maestro, stillShots changed, captureSave background$/,
  )
  assert.match(log, /use: sign-in in full \(the first in this run; later ones take sign-in-quick\)/)
  assert.equal(
    log.match(/use: sign-in through the shortcut sign-in-quick \(1 step instead of 2\)/g)?.length,
    2,
  )
})

test('a flow with needs: is refused before anything starts, naming the flows that run it', async () => {
  const dir = mkdtempSync(join(root, 'p-'))
  writeFileSync(
    join(dir, 'flows.config.yaml'),
    'flows: flows\nstore: .trazo\ntargets:\n  mobile:\n    kind: app\n    web: http://127.0.0.1:1\n',
  )
  mkdirSync(join(dir, 'flows'))
  const files: Record<string, string> = {
    'sign-in': `needs: [account, pin]\nsteps:\n${step('home')}`,
    'sign-in-shortcut': `shortcut: sign-in\nneeds: [account]\nsteps:\n${step('home')}`,
    // Needs a value too, so it passes its callers' values on: its own callers run it.
    'with-profile': `needs: [account]\nsteps:\n  - use: sign-in\n`,
    'app-sign-in': `steps:\n  - use: sign-in\n`,
    'app-profile': `steps:\n  - use: with-profile\n`,
    after: `from: sign-in@home\nsteps:\n${step('next')}`,
  }
  for (const [name, body] of Object.entries(files))
    writeFileSync(join(dir, 'flows', `${name}.flow.yaml`), `name: ${name}\ntitle: ${name}\n${body}`)
  const config = loadConfig(join(dir, 'flows.config.yaml'))
  const { store } = fakeStore()
  let created = false
  store.createRun = () => {
    created = true
  }
  await assert.rejects(
    run({ ...quick, config, flows: ['sign-in'], providers: fakeProvider(), store }),
    {
      message:
        '`sign-in` needs `account`, `pin` from a flow that uses it; run one of those: after, app-profile, app-sign-in.',
    },
  )
  await assert.rejects(
    run({ ...quick, config, flows: ['sign-in-shortcut'], providers: fakeProvider(), store }),
    {
      message:
        /^`sign-in-shortcut` needs `account` from a flow that uses it; run one of those: after, app-profile, app-sign-in\.$/,
    },
  )
  assert.equal(created, false)
})

test('the permissions of a flow go to its own relaunch only; the next flow starts from the default', async () => {
  const config = project(
    { denied: [step('form')], plain: [step('form')], pulls: [step('form')] },
    { denied: 'permissions: { camera: deny, location: unset }\n', pulls: 'from: denied@form\n' },
  )
  const { store } = fakeStore()
  const calls: string[] = []
  const lines: string[] = []
  const r = await run({
    ...quick,
    config,
    flows: ['denied', 'plain', 'pulls', 'denied'],
    providers: fakeProvider({}, calls),
    store,
    log: (l) => lines.push(l),
  })
  assert.equal(r.result, 'ok')
  assert.deepEqual(
    calls.filter((c) => c.startsWith('relaunch')),
    [
      'relaunch {"permissions":{"camera":"deny","location":"unset"}}',
      'relaunch null',
      // `pulls` runs `denied`'s steps through `from:`, with its own permissions: none.
      'relaunch null',
      'relaunch {"permissions":{"camera":"deny","location":"unset"}}',
    ],
  )
  assert.deepEqual(
    lines.filter((l) => l.includes('permissions')),
    [
      'flow denied: permissions camera deny, location unset',
      'flow denied: permissions camera deny, location unset',
    ],
  )
})

// Silent if wrong: a flow reset in place after one that failed, or after one that changed what the process
// keeps (a permission, a text size), would start from that flow's leftovers.
// Silent if wrong: a reset in place after a flow that granted a permission in a system dialog starts the next
// flow with the permission granted.
test('after: relaunch makes the next flow relaunch, also with start: reset', async () => {
  const config = project(
    { a: [step('form')], grants: [step('form')], b: [step('form')], c: [step('form')] },
    {
      grants: 'after: relaunch\n',
    },
  )
  const { store } = fakeStore()
  const calls: string[] = []
  await run({
    ...quick,
    config,
    flows: ['a', 'grants', 'b', 'c'],
    providers: fakeProvider({}, calls),
    store,
    speed: {
      name: 'fast',
      shortcuts: 'never',
      animations: 'on',
      settle: 'normal',
      start: 'reset',
      drive: 'maestro',
      stillShots: 'changed',
      captureSave: 'background',
    },
  })
  assert.deepEqual(
    calls.filter((c) => c.startsWith('relaunch')),
    ['relaunch null', 'relaunch {"reset":true}', 'relaunch null', 'relaunch {"reset":true}'],
  )
})

// Silent if wrong: a flow marked `after: relaunch` made only of `use:` steps owns no resolved step, and the next flow
// would be reset in place with what the used flows left in the system.
test('after: relaunch holds on a flow of use: steps only, and through from: and use: at any depth', () => {
  const f = (name: string, more: Partial<Flow>) =>
    [name, { name, title: name, steps: [], ...more } as unknown as Flow] as const
  const flows = new Map([
    f('grants', { steps: [{ on: 'mobile' }] as Flow['steps'] }),
    f('wrapper', { after: 'relaunch', steps: [{ use: 'grants' }] as Flow['steps'] }),
    f('outer', { steps: [{ use: 'wrapper' }] as Flow['steps'] }),
    f('later', { from: { flow: 'outer', screen: 'x' } } as Partial<Flow>),
  ])
  assert.equal(relaunchAfter(flows, 'wrapper'), true)
  assert.equal(relaunchAfter(flows, 'outer'), true)
  assert.equal(relaunchAfter(flows, 'later'), true)
  assert.equal(relaunchAfter(flows, 'grants'), false)
})

test('start: reset replaces the relaunch only after a passing flow, and only between flows that start alike', async () => {
  const config = project(
    {
      a: [step('form')],
      b: [step('form')],
      denied: [step('form')],
      c: [step('form')],
      d: [step('form')],
    },
    { denied: 'permissions: { camera: deny }\n' },
  )
  const { store } = fakeStore()
  const calls: string[] = []
  const r = await run({
    ...quick,
    config,
    flows: ['a', 'b', 'denied', 'c', 'd', 'a', 'b'],
    providers: fakeProvider({ 'd:1': 'fail' }, calls),
    store,
    speed: {
      name: 'fast',
      shortcuts: 'never',
      animations: 'on',
      settle: 'normal',
      start: 'reset',
      drive: 'maestro',
      stillShots: 'changed',
      captureSave: 'background',
    },
  })
  assert.equal(r.result, 'failed')
  assert.deepEqual(
    calls.filter((c) => c.startsWith('relaunch')),
    [
      'relaunch null', // a: the session's first flow
      'relaunch {"reset":true}', // b after a
      'relaunch {"permissions":{"camera":"deny"}}', // denied: a start of its own
      'relaunch null', // c after denied
      'relaunch {"reset":true}', // d after c
      'relaunch null', // a after d, which failed
      'relaunch {"reset":true}', // b after a
    ],
  )
  // Without `start: reset` every flow relaunches, as before.
  calls.length = 0
  await run({ ...quick, config, flows: ['a', 'b'], providers: fakeProvider({}, calls), store })
  assert.deepEqual(
    calls.filter((c) => c.startsWith('relaunch')),
    ['relaunch null', 'relaunch null'],
  )
})

// Silent if wrong: a large-text flow run at the device's own size, or the next flow left in large text.
test("a flow's fontScale goes to its own relaunch with its permissions, and the web refuses it", async () => {
  const config = project(
    { big: [step('form')], plain: [step('form')], both: [step('form')] },
    { big: 'fontScale: 1.5\n', both: 'fontScale: 2\npermissions: { camera: deny }\n' },
  )
  const { store } = fakeStore()
  const calls: string[] = []
  const lines: string[] = []
  const r = await run({
    ...quick,
    config,
    flows: ['big', 'plain', 'both'],
    providers: fakeProvider({}, calls),
    store,
    log: (l) => lines.push(l),
  })
  assert.equal(r.result, 'ok')
  assert.deepEqual(
    calls.filter((c) => c.startsWith('relaunch')),
    [
      'relaunch {"fontScale":1.5}',
      'relaunch null',
      'relaunch {"permissions":{"camera":"deny"},"fontScale":2}',
    ],
  )
  assert.deepEqual(
    lines.filter((l) => l.includes('fontScale')),
    ['flow big: fontScale 1.5', 'flow both: fontScale 2'],
  )
  const { flows } = loadFlows(config)
  const big = flows.get('big')
  assert.ok(big)
  assert.equal(phoneTextOnly(big, 'ios'), undefined)
  assert.equal(
    phoneTextOnly(big, 'web'),
    "`big` sets `fontScale`, a phone's system text size, which a browser does not have: run it with --platform ios or android. On the web, large text is tested with a narrow window, such as `--viewport 320x800`.",
  )
  const plain = flows.get('plain')
  assert.ok(plain)
  assert.equal(phoneTextOnly(plain, 'web'), undefined)
})

// A step with `capture: false` (a system picker that shows a person's data) has
// nothing of its screen read or kept, on any path.
const unkept = (extra = '') =>
  `  - on: mobile\n    capture: false\n    do:\n      - tap: Pick\n${extra}`
/** The calls the session got after `step <id>` and before the next step. */
const callsAfter = (calls: string[], id: string) => {
  const from = calls.indexOf(`step ${id}`)
  const next = calls.findIndex((c, i) => i > from && c.startsWith('step '))
  return calls.slice(from + 1, next === -1 ? undefined : next)
}

test('capture: false, failing: no tree and no screenshot, nothing stored, the log says so', async () => {
  const config = project({ f: [unkept(), step('done')] })
  const { store, steps, puts } = fakeStore()
  const calls: string[] = []
  const lines: string[] = []
  const r = await run({
    ...quick,
    config,
    flows: ['f'],
    providers: fakeProvider({ 'f:2': 'fail' }, calls),
    store,
    log: (l) => lines.push(l),
  })
  assert.equal(r.result, 'failed')
  assert.deepEqual(callsAfter(calls, 'f:2'), [])
  const s2 = steps.find((s) => s.index === 2)
  assert.equal(s2?.result, 'failed')
  assert.equal(s2?.captured, false)
  assert.equal(s2?.image, undefined)
  assert.equal(s2?.tree, undefined)
  // Step 1's screenshot and tree only.
  assert.equal(puts.length, 2)
  assert.ok(lines.includes('f step 2: not captured (capture: false)'))
})

test('capture: false, passing: nothing read; the next named step keeps the baseline from before it', async () => {
  // start → the picker step → `done`, whose tap does nothing: it must still change the screen.
  const config = project({ f: [unkept(), step('done')] })
  const { store, steps } = fakeStore()
  const calls: string[] = []
  await run({
    ...quick,
    config,
    flows: ['f'],
    providers: fakeProvider({ 'f:3': 'stay' }, calls),
    store,
  })
  assert.deepEqual(callsAfter(calls, 'f:2'), [])
  assert.deepEqual(brief(steps), [
    '1 start ok',
    '2 - ok',
    '3 done failed: The screen did not change after this step; a tap may have landed on something else.',
  ])
})

test('capture: false: no status match, no deep-link guard and no save, even when the step has them', async () => {
  const config = project(
    {
      f: [
        `  - on: mobile\n    capture: false\n    open: /requests/1001\n    expect:\n      - status: ok\n`,
        unkept('    save:\n      name: { textOf: { id: name } }\n'),
      ],
    },
    {},
    // The screen after step 1 shows `start`, which reads as an error.
    '    deepLinkGuard: true\n    statuses: { error: [start] }\n',
  )
  const { store, steps } = fakeStore()
  const calls: string[] = []
  await run({ ...quick, config, flows: ['f'], providers: fakeProvider({}, calls), store })
  // One `step` call each: no probe with an id that cannot exist; nothing read after either.
  assert.deepEqual(
    calls.filter((c) => c.startsWith('step ')),
    ['step f:1', 'step f:2', 'step f:3'],
  )
  assert.deepEqual(callsAfter(calls, 'f:2'), [])
  assert.deepEqual(callsAfter(calls, 'f:3'), [])
  assert.equal(steps.find((s) => s.index === 2)?.status, undefined)
  assert.deepEqual(brief(steps).slice(1), [
    '2 - ok',
    '3 - failed: A step with `capture: false` reads nothing from the screen, so it saves no value.',
  ])
})
