import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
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
