import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { test } from 'node:test'
import { imageSize } from '@trazo/diff/masks'
import { openStore } from '@trazo/store'
import sharp from 'sharp'
import type { Model } from '../src/model/types.ts'
import { imagesOf, publish } from '../src/server/publish.ts'
import { makeSample } from './fixture.ts'

test('publish refuses an export folder that holds the store, before writing anything', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-publish-'))
  try {
    const { config } = await makeSample(dir)
    // The store is <dir>/.trazo: replacing an export at <dir> would delete it.
    await assert.rejects(publish({ config, out: dir }), /The store is inside/)
    await assert.rejects(publish({ config, out: join(dir, '.trazo', 'site') }), /outside the store/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// Silent if wrong: the page asks for `objects/<hash>.webp`, or `.png` for the ones the model names,
// so an image left out or under another name is a hole in the published viewer that no build reports.
test('publish writes every image the model names, as the store has it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-publish-'))
  try {
    const { config } = await makeSample(dir)
    // A capture of a very tall viewport, over WebP's 16383 px.
    const store = openStore(join(dir, '.trazo'))
    const tall = { create: { width: 400, height: 17000, channels: 3 as const, background: '#fff' } }
    const image = await store.putImage(new Uint8Array(await sharp(tall).png().toBuffer()))
    const [a] = store.captures('mobile', 'a')
    const id = 'run-4'
    const started = '2026-12-04T10:00:00.000Z'
    store.createRun({ id, started, machine: 'test', platform: 'web' })
    const step = { flow: 'two', index: 1, target: 'mobile', platform: 'web', profile: 'web-390' }
    store.addStep(store.addFlowRun(id, { name: 'two', hash: 'h' }), {
      ...step,
      screen: 'tall',
      image,
      tree: a?.tree as string,
      result: 'ok',
      ms: 1,
    })
    store.close()

    const out = join(dir, 'site')
    const done = await publish({ config, out }).catch((e: Error) => e)
    // Without a built app (a fresh checkout) there is nothing to publish.
    if (done instanceof Error) return assert.match(done.message, /not built/)
    const model = JSON.parse(readFileSync(join(out, 'model.json'), 'utf8')) as Model
    // Screen a's is a PNG from before WebP; the tall one stays a PNG.
    const png = [a?.image as string, image].sort()
    assert.deepEqual([...(model.png ?? [])].sort(), png)
    const files = readdirSync(join(out, 'objects')).sort()
    const asked = [...imagesOf(model).full].map((h) => `${h}.${png.includes(h) ? 'png' : 'webp'}`)
    assert.deepEqual(files, asked.sort())
    for (const f of files) {
      const bytes = readFileSync(join(out, 'objects', f))
      const { format } = await sharp(bytes).metadata()
      assert.equal(`.${format}`, extname(f))
      assert.deepEqual(imageSize(bytes), f.startsWith(image) ? [400, 17000] : [60, 120])
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
