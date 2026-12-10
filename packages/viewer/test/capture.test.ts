// A step with `capture: false` (spec 6.4) has no image on purpose: the model says so, and the
// store keeps the flag through an old store's missing column.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadConfig } from '@trazo/format'
import { openStore } from '@trazo/store'
import { buildModel } from '../src/model/build.ts'

test('a step with capture: false is marked not captured; a backend step is not', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-viewer-capture-'))
  try {
    writeFileSync(
      join(dir, 'flows.config.yaml'),
      'targets:\n  mobile: { kind: app, web: http://127.0.0.1:1 }\n  api: { kind: backend, url: http://127.0.0.1:1 }\n',
    )
    mkdirSync(join(dir, 'flows'))
    writeFileSync(
      join(dir, 'flows', 'p.flow.yaml'),
      'name: p\ntitle: Picker\nsteps:\n  - on: mobile\n    capture: false\n    do: [{ tap: Pick }]\n  - on: api\n    call: { method: GET, path: /x }\n',
    )
    const config = loadConfig(join(dir, 'flows.config.yaml'))
    const store = openStore(join(dir, '.trazo'))
    store.createRun({
      id: 'run-1',
      started: '2026-12-10T10:00:00.000Z',
      machine: 'test',
      platform: 'ios',
    })
    const fr = store.addFlowRun('run-1', { name: 'p', hash: 'h' })
    store.addStep(fr, {
      flow: 'p',
      index: 1,
      target: 'mobile',
      platform: 'ios',
      profile: 'ios-x',
      result: 'failed',
      ms: 10,
      error: 'Action 1, tap "Pick": Element not found.',
      captured: false,
    })
    store.addStep(fr, {
      flow: 'p',
      index: 2,
      target: 'api',
      platform: 'backend',
      result: 'not-run',
      ms: 0,
    })
    store.finishFlowRun(fr, 'failed')
    store.finishRun('run-1', 'failed', '2026-12-10T10:01:00.000Z')
    assert.deepEqual(
      store.steps('run-1').map((s) => [s.index, s.image, s.tree, s.captured]),
      [
        [1, null, null, false],
        [2, null, null, true],
      ],
    )
    store.close()
    const model = await buildModel({ config, readOnly: false })
    assert.deepEqual(
      model.visits[0]?.items.map((i) => [i.step, i.notCaptured ?? false]),
      [
        [1, true],
        [2, false],
      ],
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
