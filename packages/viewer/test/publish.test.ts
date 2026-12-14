import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { imageSize } from '@trazo/diff/masks'
import { publish } from '../src/server/publish.ts'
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

// Silent if wrong: the page asks for `objects/<hash>.webp`, so an image left out or left as a PNG
// from before is a hole in the published viewer that no build reports.
test('publish writes every image as WebP, also the ones the store has as PNG', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-publish-'))
  try {
    const { config } = await makeSample(dir)
    const out = join(dir, 'site')
    const done = await publish({ config, out }).catch((e: Error) => e)
    // Without a built app (a fresh checkout) there is nothing to publish.
    if (done instanceof Error) return assert.match(done.message, /not built/)
    const files = readdirSync(join(out, 'objects'))
    assert.equal(files.length, done.images)
    for (const f of files) {
      assert.match(f, /^[0-9a-f]{64}\.webp$/)
      const bytes = readFileSync(join(out, 'objects', f))
      assert.equal(bytes.toString('latin1', 8, 12), 'WEBP')
      assert.deepEqual(imageSize(bytes), [60, 120])
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
