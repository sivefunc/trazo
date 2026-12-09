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
    const [copy] = copies.get('fixtures/window.png') as string[]
    assert.match(copy as string, /run\/media\/\d+-1\.png$/)
    assert.equal(readFileSync(copy as string, 'utf8'), 'png bytes')
    assert.ok(statSync(copy as string).mtimeMs >= before - 1000, 'the copy is dated now')
    assert.ok(statSync(copy as string).birthtimeMs >= before - 1000, 'and was born now')
    assert.equal(copies.size, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('two uploads of the same file get two copies, in the order of the uploads', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-media-'))
  try {
    writeFileSync(join(dir, 'window.png'), 'png bytes')
    writeFileSync(join(dir, 'card.png'), 'card bytes')
    let n = 0
    const step = {
      on: 'mobile',
      flow: 'f',
      index: 4,
      at: { file: 'f.flow.yaml', line: 1, col: 1 },
      do: [
        { upload: { into: { id: 'photos-add' }, file: 'window.png' } },
        { upload: { into: { id: 'card-add' }, file: 'card.png' } },
        { upload: { into: { id: 'photos-add' }, file: 'window.png' } },
      ],
    }
    const copies = await freshCopies(step, dir, join(dir, 'run'), () => ++n)
    const windows = copies.get('window.png') as string[]
    assert.equal(windows.length, 2)
    assert.match(windows[0] as string, /-1\.png$/)
    assert.match(windows[1] as string, /-3\.png$/)
    assert.equal(readFileSync(windows[1] as string, 'utf8'), 'png bytes')
    assert.equal((copies.get('card.png') as string[]).length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
