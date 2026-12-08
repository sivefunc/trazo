import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { freshCopies } from '../src/media.ts'

test('each uploaded file gets a fresh copy, newer than the file, in the run folder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-media-'))
  try {
    mkdirSync(join(dir, 'fixtures'))
    const file = join(dir, 'fixtures', 'window.png')
    writeFileSync(file, 'png bytes')
    const old = new Date('2026-12-07T00:00:00Z')
    utimesSync(file, old, old)
    let n = 0
    const step = {
      on: 'mobile',
      flow: 'f',
      index: 4,
      at: { file: 'f.flow.yaml', line: 1, col: 1 },
      do: [
        { upload: { into: { id: 'photos-add' }, file: 'fixtures/window.png' } },
        { tap: 'Next' },
      ],
    }
    const before = Date.now()
    const copies = await freshCopies(step, dir, join(dir, 'run'), () => ++n)
    const copy = copies.get('fixtures/window.png') as string
    assert.match(copy, /run\/media\/\d+-1\.png$/)
    assert.equal(readFileSync(copy, 'utf8'), 'png bytes')
    assert.ok(statSync(copy).mtimeMs >= before - 1000, 'the copy is dated now')
    assert.ok(statSync(copy).birthtimeMs >= before - 1000, 'and was born now')
    assert.equal(copies.size, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
