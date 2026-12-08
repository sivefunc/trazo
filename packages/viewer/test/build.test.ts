import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildModel } from '../src/model/build.ts'
import { latestCapture, runsAgo, visitAt, visitScreens } from '../src/model/query.ts'
import { makeSample } from './fixture.ts'

test('the model: one change for B, one new screen C, visits in order', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-viewer-'))
  try {
    const { config, runs } = await makeSample(dir)

    const model = await buildModel({ config, readOnly: false })
    assert.deepEqual(
      model.runs.map((r) => r.id),
      runs,
    )
    assert.equal(model.flows[0]?.title, 'Two screens')

    const changed = model.changes.filter((c) => c.kind === 'changed')
    assert.equal(changed.length, 1)
    assert.equal(changed[0]?.screen, 'mobile/b')
    assert.equal(changed[0]?.from, 'run-2')
    assert.equal(changed[0]?.to, 'run-3')
    assert.ok(changed[0]?.highlight, 'the highlight image is cached')

    const added = model.changes.filter((c) => c.kind === 'new')
    assert.deepEqual(
      added.map((c) => [c.screen, c.from, c.to]),
      [['mobile/c', 'run-2', 'run-3']],
    )
    assert.equal(model.changes.length, 2)

    const v3 = visitAt(model, 'two', 'web-390', 'run-3')
    assert.deepEqual(v3 && visitScreens(v3).map((s) => s.screen), [
      'mobile/a',
      'mobile/b',
      'mobile/c',
    ])
    assert.equal(latestCapture(model, 'mobile/c', 'web-390', 'run-2'), undefined)
    const b2 = latestCapture(model, 'mobile/b', 'web-390', 'run-2')
    assert.equal(b2?.run, 'run-2')
    assert.equal(b2 && runsAgo(model, b2.run, 'run-3'), 1)

    // A rebuild reads the cached diff and gives the same changes.
    const again = await buildModel({ config, readOnly: true })
    assert.deepEqual(again.changes, model.changes)
    assert.equal(again.readOnly, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a failed step is no capture: no change, and the screen keeps its last good capture', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-viewer-'))
  try {
    const { config } = await makeSample(dir, { failB3: true })
    const model = await buildModel({ config, readOnly: false })
    assert.equal(model.changes.filter((c) => c.kind === 'changed').length, 0)
    assert.equal(latestCapture(model, 'mobile/b', 'web-390', 'run-3')?.run, 'run-2')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
