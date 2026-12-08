import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openStore } from '@trazo/store'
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

test('the model: a run cut off with no result reads interrupted, with its flow', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-viewer-'))
  try {
    const { config } = await makeSample(dir)
    const store = openStore(join(dir, '.trazo'))
    // As a kill -9 leaves it: no result, no end time, and a pid no process has (a pid before
    // the field existed reads the same).
    store.createRun({
      id: 'run-4',
      started: '2026-12-04T10:00:00.000Z',
      machine: 'm',
      platform: 'web',
    })
    store.addFlowRun('run-4', { name: 'two', hash: 'h' })
    store.close()
    const model = await buildModel({ config, readOnly: true, gitLog: false })
    const run = model.runs.find((r) => r.id === 'run-4')
    assert.equal(run?.result, 'interrupted')
    assert.deepEqual(
      run?.flows.map((f) => f.result),
      ['interrupted'],
    )
    assert.equal(model.runs.find((r) => r.id === 'run-1')?.result, 'ok')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('"runs ago" counts the runs of the capture\'s platform only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-viewer-'))
  try {
    const { config } = await makeSample(dir)
    const store = openStore(join(dir, '.trazo'))
    // Two iOS runs after web run 3, with no capture of the web screens.
    for (const id of ['run-4', 'run-5']) {
      store.createRun({
        id,
        started: `2026-12-0${id.at(-1)}T10:00:00.000Z`,
        machine: 'm',
        platform: 'ios',
      })
      store.finishRun(id, 'ok', `2026-12-0${id.at(-1)}T10:01:00.000Z`)
    }
    store.close()
    const model = await buildModel({ config, readOnly: true, gitLog: false })
    assert.equal(runsAgo(model, 'run-3', 'run-5'), 0)
    assert.equal(runsAgo(model, 'run-2', 'run-5'), 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a read-only model keeps the first line of a step error and URLs without their query', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-viewer-'))
  try {
    const { config } = await makeSample(dir)
    const store = openStore(join(dir, '.trazo'))
    store.createRun({
      id: 'run-4',
      started: '2026-12-04T10:00:00.000Z',
      machine: 'test',
      platform: 'web',
    })
    const fr = store.addFlowRun('run-4', { name: 'two', hash: 'h' })
    const step = (index: number, screen: string, result: 'ok' | 'failed', extra: object) =>
      store.addStep(fr, {
        flow: 'two',
        index,
        target: 'mobile',
        platform: 'web',
        profile: 'web-390',
        screen,
        image: store.captures('mobile', 'a')[0]?.image as string,
        result,
        ms: 10,
        ...extra,
      })
    step(1, 'a', 'ok', { url: 'http://127.0.0.1:1/a?code=secret-code#token=abc' })
    const error = `\`./seed.sh --token s3cret\` exited with 1: ${'x'.repeat(300)}\nline two: /home/someone/.env`
    step(2, 'b', 'failed', { error })
    store.finishFlowRun(fr, 'failed')
    store.finishRun('run-4', 'failed', '2026-12-04T10:01:00.000Z')
    store.close()

    const published = await buildModel({ config, readOnly: true, cache: false, gitLog: false })
    const a4 = published.captures.find((c) => c.run === 'run-4' && c.screen === 'mobile/a')
    assert.equal(a4?.url, 'http://127.0.0.1:1/a')
    const failed = published.visits
      .find((v) => v.run === 'run-4')
      ?.items.find((i) => i.result === 'failed')
    assert.equal(failed?.error?.length, 160)
    assert.ok(failed?.error?.startsWith('`./seed.sh --token s3cret` exited with 1: xxx'))
    assert.ok(failed?.error?.endsWith('…'))
    assert.ok(!JSON.stringify(published).includes('secret-code'))
    assert.ok(!JSON.stringify(published).includes('line two'))

    // Locally (serve) the model keeps them whole.
    const local = await buildModel({ config, readOnly: false, cache: false, gitLog: false })
    assert.ok(JSON.stringify(local).includes('secret-code'))
    assert.ok(JSON.stringify(local).includes('line two'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
