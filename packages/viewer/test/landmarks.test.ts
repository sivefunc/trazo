import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openStore } from '@trazo/store'
import { buildModel } from '../src/model/build.ts'
import { makeSample } from './fixture.ts'

// Silent if wrong: the screen page would show no landmarks, or the wrong ones, for the run's check.
test('the model carries the landmarks a flow lists and those kept with an accepted capture', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-viewer-'))
  try {
    const { config, runs } = await makeSample(dir)
    writeFileSync(
      join(dir, 'flows', 'two.flow.yaml'),
      'name: two\ntitle: Two screens\nsteps:\n  - on: mobile\n    screen: a\n    landmarks: [Welcome, { id: start }]\n  - on: mobile\n    screen: b\n',
    )
    // Another flow lists some for the same screen: the page says so (review question b).
    writeFileSync(
      join(dir, 'flows', 'welcome.flow.yaml'),
      'name: welcome\ntitle: Welcome\nsteps:\n  - on: mobile\n    screen: a\n    landmarks: [Hello]\n',
    )
    const store = openStore(join(dir, '.trazo'))
    const last = runs.at(-1) as string
    const shot = (await buildModel({ config, readOnly: false })).captures.find(
      (c) => c.screen === 'mobile/b' && c.run === last,
    )
    assert.ok(shot)
    store.accept({
      target: 'mobile',
      screen: 'b',
      profile: 'web-390',
      image: shot.image,
      tree: shot.tree ?? null,
      acceptedBy: 'person',
      at: '2026-12-09T10:00:00.000Z',
      note: null,
      run: last,
      landmarks: ['Screen B'],
    })
    store.close()

    const model = await buildModel({ config, readOnly: false })
    assert.deepEqual(model.screens.find((s) => s.key === 'mobile/a')?.landmarks, {
      items: ['Welcome', { id: 'start' }],
      flow: 'two',
      others: 1,
    })
    assert.equal(model.screens.find((s) => s.key === 'mobile/b')?.landmarks, undefined)
    const acc = model.accepted.find((a) => a.screen === 'mobile/b')
    assert.deepEqual(acc?.landmarks, ['Screen B'])
    assert.equal(acc?.run, last)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
