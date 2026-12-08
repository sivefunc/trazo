import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StepRow } from '@trazo/store'
import { splitReached } from '../src/diff.ts'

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
  result,
  ms: 1,
  error: null,
  masks: [],
  replaces: [],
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
