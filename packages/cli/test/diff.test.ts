import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openStore, type StepRow } from '@trazo/store'
import { diffCommand, splitReached } from '../src/diff.ts'
import { UsageError } from '../src/output.ts'

const row = (index: number, screen: string, result = 'ok'): StepRow => ({
  flowRun: 1,
  run: 'r',
  runFlow: 'f',
  flow: 'f',
  index,
  target: 'mobile',
  platform: 'android',
  profile: 'android-x',
  screen,
  image: 'i',
  tree: 't',
  url: null,
  note: null,
  result,
  ms: 1,
  error: null,
  masks: [],
  replaces: [],
  status: 'ok',
  captured: true,
})
const screens = (rows: StepRow[]) => rows.map((r) => `${r.index} ${r.screen}`)

test('screens after the step where run B failed are not reached, not removed', () => {
  const a = ['home', 'form', 'review', 'done'].map((s, i) => row(i + 1, s))
  const b = [row(1, 'home'), row(2, 'form'), row(3, 'review', 'failed'), row(4, 'done', 'not-run')]
  const cut = splitReached({ result: 'ok', steps: a }, { result: 'failed', steps: b })
  assert.deepEqual(screens(cut.a), ['1 home', '2 form'])
  assert.deepEqual(screens(cut.notReachedInB), ['3 review', '4 done'])
  assert.deepEqual(screens(cut.b), screens(b))
  assert.deepEqual(cut.notReachedInA, [])
})

test('an interrupted run reached the steps it wrote; a run A that failed limits B the same way', () => {
  const full = ['home', 'form', 'review'].map((s, i) => row(i + 1, s))
  const cutOff = splitReached(
    { result: 'ok', steps: full },
    { result: 'interrupted', steps: full.slice(0, 1) },
  )
  assert.deepEqual(screens(cutOff.notReachedInB), ['2 form', '3 review'])
  const failedA = splitReached(
    { result: 'failed', steps: [row(1, 'home'), row(2, 'form', 'failed')] },
    { result: 'ok', steps: full },
  )
  assert.deepEqual(screens(failedA.b), ['1 home'])
  assert.deepEqual(screens(failedA.notReachedInA), ['2 form', '3 review'])
  // Both passed: nothing is cut.
  const both = splitReached({ result: 'ok', steps: full }, { result: 'ok', steps: full })
  assert.equal(both.a.length + both.b.length, 6)
})

test('trazo diff refuses runs of two platforms, and says when A started after B', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-diff-'))
  try {
    writeFileSync(
      join(dir, 'flows.config.yaml'),
      'targets:\n  mobile:\n    kind: app\n    web: http://127.0.0.1:1\n    ios: dev.example\n',
    )
    const store = openStore(join(dir, '.trazo'))
    const run = (id: string, platform: string, started: string) => {
      store.createRun({ id, started, machine: 'm', platform })
      store.finishRun(id, 'ok', started)
    }
    run('web-1', 'web', '2026-12-01T00:00:00.000Z')
    run('ios-1', 'ios', '2026-12-02T00:00:00.000Z')
    run('web-2', 'web', '2026-12-03T00:00:00.000Z')
    store.close()
    const args = (runs: string[]) => ({ runs, json: true, cwd: dir })
    await assert.rejects(
      diffCommand(args(['web-1', 'ios-1'])),
      (e: unknown) =>
        e instanceof UsageError &&
        e.message ===
          'Run `web-1` is web and run `ios-1` is ios; diff compares two runs of one platform.',
    )
    const said: string[] = []
    const error = console.error
    const log = console.log
    console.error = (line: string) => said.push(line)
    console.log = () => {}
    try {
      assert.equal(await diffCommand(args(['web-2', 'web-1'])), 0)
    } finally {
      console.error = error
      console.log = log
    }
    assert.deepEqual(said, [
      'Note: run A (`web-2`) started after run B (`web-1`); B is read as the newer run.',
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
