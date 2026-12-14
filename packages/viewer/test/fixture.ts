// A small store for the viewer's tests: one flow `two` (screens a, b) run three times; in run 3
// screen b looks different and a new screen c appears. `failB3` marks run 3's step on b failed.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig } from '@trazo/format'
import { openStore } from '@trazo/store'
import sharp from 'sharp'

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

export async function makeSample(dir: string, opts: { failB3?: boolean } = {}) {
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
  // Screen a is as a store from before WebP has it: a PNG under its own hash.
  const imgA = store.put(await png('#ffffff', '#2244aa'), 'png')
  const imgB1 = await store.putImage(await png('#ffffff', '#22aa44'))
  const imgB2 = await store.putImage(await png('#ffffff', '#dd2222'))
  const imgC = await store.putImage(await png('#eeeeee', '#888888'))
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
        result: opts.failB3 && i === 2 && screen === 'b' ? 'failed' : 'ok',
        ms: 10,
      })
    step(1, 'a', imgA, trees.a)
    step(2, 'b', i === 2 ? imgB2 : imgB1, trees.b)
    if (i === 2) step(3, 'c', imgC, trees.c)
    store.finishFlowRun(fr, 'ok')
    store.finishRun(id, 'ok', `2026-12-0${i + 1}T10:01:00.000Z`)
  }
  store.close()
  return { config, runs }
}
