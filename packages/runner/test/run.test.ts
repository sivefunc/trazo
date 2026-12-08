// `run()` with a fake provider and a fake store: no device, no browser. One case per rule,
// and two errors that used to pass.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadConfig, type ResolvedStep } from '@trazo/format'
import type { ElementNode, Provider, Session } from '@trazo/provider-api'
import { type FlowOutcome, run, type StepRecord, type StoreWriter } from '../src/run.ts'

const root = mkdtempSync(join(tmpdir(), 'trazo-run-'))
after(() => rmSync(root, { recursive: true, force: true }))

const step = (screen: string | undefined, extra = '') =>
  `  - on: mobile\n${screen ? `    screen: ${screen}\n` : ''}    do:\n      - tap: Next\n${extra}`

/** A project with one app target and these flows (name → YAML steps). */
function project(flows: Record<string, string[]>) {
  const dir = mkdtempSync(join(root, 'p-'))
  writeFileSync(
    join(dir, 'flows.config.yaml'),
    'flows: flows\nstore: .trazo\ntargets:\n  mobile:\n    kind: app\n    web: http://127.0.0.1:1\n',
  )
  mkdirSync(join(dir, 'flows'))
  for (const [name, steps] of Object.entries(flows))
    writeFileSync(
      join(dir, 'flows', `${name}.flow.yaml`),
      `name: ${name}\ntitle: ${name}\nsteps:\n  - on: mobile\n    screen: start\n${steps.join('')}`,
    )
  return loadConfig(join(dir, 'flows.config.yaml'))
}

type Behavior = 'stay' | 'fail' | 'tree-throws' | 'shot-throws'

/**
 * A session whose screen is the text of the last named step. `behave` says what a step does
 * instead, by `flow:index`: stay on the screen, fail, or break the tree read or the screenshot.
 */
function fakeProvider(behave: Record<string, Behavior> = {}) {
  let screen = ''
  let broken: Behavior | undefined
  const tree = (): ElementNode => ({
    role: 'group',
    bounds: [0, 0, 100, 100],
    children: [{ role: 'text', text: screen, bounds: [0, 0, 100, 10], children: [] }],
  })
  const session: Session = {
    profile: 'web-390',
    async relaunch() {
      screen = ''
    },
    async step(s: ResolvedStep) {
      const b = behave[`${s.flow}:${s.index}`]
      broken = b === 'tree-throws' || b === 'shot-throws' ? b : undefined
      if (b === 'fail') return { ok: false, error: 'Next is not on the screen.', ms: 1 }
      if (b !== 'stay' && s.screen !== undefined) screen = s.screen
      return { ok: true, ms: 1 }
    },
    async screenshot() {
      if (broken === 'shot-throws') throw new Error('the device went away')
      return new Uint8Array([1, 2, 3])
    },
    async tree() {
      if (broken === 'tree-throws') throw new Error('inspect_screen timed out')
      return tree()
    },
    async read() {
      return ''
    },
    replay() {
      return undefined
    },
    async stop() {},
  }
  const provider: Provider = {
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
  const runs = new Map<string, { result?: FlowOutcome }>()
  const flowRuns: { name: string; result?: FlowOutcome }[] = []
  const steps: (StepRecord & { flowRun: number })[] = []
  let thrown = false
  const store: StoreWriter = {
    dir: join(root, 'store'),
    put: () => 'f'.repeat(64),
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
  return { store, runs, flowRuns, steps }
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

test('arrival: a landmark that is not on the screen fails the step', async () => {
  const config = project({ f: [step('form', '    landmarks: [Sign in]\n')] })
  const { store, steps } = fakeStore()
  await run({ ...quick, config, flows: ['f'], providers: fakeProvider(), store })
  assert.deepEqual(brief(steps), [
    '1 start ok',
    '2 form failed: Landed on the wrong screen: "Sign in" is missing.',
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
