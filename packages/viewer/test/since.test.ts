import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openStore } from '@trazo/store'
import { buildModel } from '../src/model/build.ts'
import type { Model } from '../src/model/types.ts'
import { publish } from '../src/server/publish.ts'
import { makeSample } from './fixture.ts'

// Silent if wrong: an older run's screenshot or id in the folder is data the cut was meant to keep out.
test('publish with a cut: no run before it reaches the folder, not even through an acceptance', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-since-'))
  try {
    const { config } = await makeSample(dir)
    const store = openStore(join(dir, '.trazo'))
    // Screen b looked one way in runs 1 and 2, another in run 3. Run 2's look was accepted, and
    // a label names runs 1 and 2: both would bring run 2's screenshot back as a "before".
    const old = store.captures('mobile', 'b').find((c) => c.run === 'run-2')
    assert.ok(old?.image && old.tree)
    const oldImage = old.image
    store.accept({
      target: 'mobile',
      screen: 'b',
      profile: 'web-390',
      image: oldImage,
      tree: old.tree,
      acceptedBy: 'person',
      at: '2026-12-02T11:00:00.000Z',
      note: null,
      run: 'run-2',
    })
    store.addLabel({
      target: 'mobile',
      screen: 'b',
      profile: 'web-390',
      runA: 'run-1',
      runB: 'run-2',
      verdict: 'intended',
      reason: 'fine',
      labeledBy: 'person',
      at: '2026-12-02T11:00:00.000Z',
    })
    store.close()

    // Without a cut the acceptance makes run 2's screenshot the "before" of a change.
    const all = await buildModel({ config, readOnly: true, gitLog: false })
    assert.ok(all.changes.some((c) => c.before === oldImage))

    const out = join(dir, 'site')
    const done = await publish({ config: { ...config, publishSince: 'run-3' }, out }).catch(
      (e: Error) => e,
    )
    if (done instanceof Error) return assert.match(done.message, /not built/)
    assert.deepEqual(done.since, { at: '2026-12-03T10:00:00.000Z', run: 'run-3' })
    const text = readFileSync(join(out, 'model.json'), 'utf8')
    const model = JSON.parse(text) as Model
    assert.deepEqual(
      model.runs.map((r) => r.id),
      ['run-3'],
    )
    for (const id of ['run-1', 'run-2', oldImage]) assert.ok(!text.includes(id), `${id} in model`)
    assert.deepEqual(model.accepted, [])
    assert.deepEqual(model.labels, [])
    const files = [...readdirSync(join(out, 'objects')), ...readdirSync(join(out, 'thumbs'))]
    assert.ok(!files.some((f) => f.startsWith(oldImage)), 'old screenshot written')
    assert.ok(files.length > 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a cut is a run id or an ISO date-time; anything else, or a cut past every run, is refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-since-'))
  try {
    const { config } = await makeSample(dir)
    const at = await buildModel({
      config,
      readOnly: true,
      gitLog: false,
      since: '2026-12-02T12:00Z',
    })
    assert.deepEqual(
      at.runs.map((r) => r.id),
      ['run-3'],
    )
    assert.deepEqual(at.since, { at: '2026-12-02T12:00:00.000Z' })
    const byId = await buildModel({ config, readOnly: true, gitLog: false, since: 'run-2' })
    assert.deepEqual(
      byId.runs.map((r) => r.id),
      ['run-2', 'run-3'],
    )
    await assert.rejects(
      buildModel({ config, readOnly: true, since: 'yesterday' }),
      /neither a run of this store nor an ISO date-time/,
    )
    await assert.rejects(
      buildModel({ config, readOnly: true, since: '2027-01-01' }),
      /No run of this store is at or after/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
