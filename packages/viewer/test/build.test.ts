import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadConfig } from '@trazo/format'
import { openStore } from '@trazo/store'
import sharp from 'sharp'
import { buildModel } from '../src/model/build.ts'
import { latestCapture, runsAgo, visitAt, visitScreens } from '../src/model/query.ts'

const png = (color: string, box?: string) =>
  sharp({ create: { width: 60, height: 120, channels: 4, background: color } })
    .composite(
      box
        ? [
            {
              input: {
                create: { width: 30, height: 30, channels: 4, background: box },
              },
              left: 15,
              top: 45,
            },
          ]
        : [],
    )
    .png()
    .toBuffer()
    .then((b) => new Uint8Array(b))

const tree = (title: string) =>
  new TextEncoder().encode(
    JSON.stringify({
      role: 'group',
      bounds: [0, 0, 60, 120],
      children: [{ role: 'text', text: title, bounds: [5, 5, 50, 10], children: [] }],
    }),
  )

test('the model: one change for B, one new screen C, visits in order', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-viewer-'))
  try {
    writeFileSync(
      join(dir, 'flows.config.yaml'),
      'targets:\n  mobile:\n    kind: app\n    web: http://127.0.0.1:1\n',
    )
    mkdirSync(join(dir, 'flows'))
    writeFileSync(
      join(dir, 'flows', 'two.flow.yaml'),
      'name: two\ntitle: Two screens\nsteps:\n  - on: mobile\n    screen: a\n  - on: mobile\n    screen: b\n',
    )
    const config = loadConfig(join(dir, 'flows.config.yaml'))
    const store = openStore(join(dir, '.trazo'))
    const imgA = store.put(await png('#ffffff', '#2244aa'), 'png')
    const imgB1 = store.put(await png('#ffffff', '#22aa44'), 'png')
    const imgB2 = store.put(await png('#ffffff', '#dd2222'), 'png')
    const imgC = store.put(await png('#eeeeee', '#888888'), 'png')
    const trees = {
      a: store.put(tree('Screen A'), 'json'),
      b: store.put(tree('Screen B'), 'json'),
      c: store.put(tree('Screen C'), 'json'),
    }
    const runs = ['run-1', 'run-2', 'run-3']
    for (const [i, id] of runs.entries()) {
      store.createRun({
        id,
        started: `2026-12-0${i + 1}T10:00:00.000Z`,
        machine: 'test',
        platform: 'web',
      })
      const fr = store.addFlowRun(id, { name: 'two', hash: 'h' })
      const step = (index: number, screen: string, image: string, t: string) =>
        store.addStep(fr, {
          flow: 'two',
          index,
          target: 'mobile',
          platform: 'web',
          profile: 'web-390',
          screen,
          image,
          tree: t,
          result: 'ok',
          ms: 10,
        })
      step(1, 'a', imgA, trees.a)
      step(2, 'b', i === 2 ? imgB2 : imgB1, trees.b)
      if (i === 2) step(3, 'c', imgC, trees.c)
      store.finishFlowRun(fr, 'ok')
      store.finishRun(id, 'ok', `2026-12-0${i + 1}T10:01:00.000Z`)
    }
    store.close()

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
