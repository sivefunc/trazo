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

test('an upload that may keep its name gets it, in a folder of its own; the others are numbered', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-media-'))
  try {
    writeFileSync(join(dir, 'proof.pdf'), '%PDF-1.4')
    writeFileSync(join(dir, 'window.png'), 'png bytes')
    let n = 0
    const step = {
      on: 'mobile',
      flow: 'f',
      index: 4,
      at: { file: 'f.flow.yaml', line: 1, col: 1 },
      do: [
        { upload: { into: { id: 'a' }, file: 'proof.pdf', picker: 'files' as const } },
        { upload: { into: { id: 'a' }, file: 'proof.pdf', picker: 'files' as const } },
        { upload: { into: { id: 'b' }, file: 'window.png' } },
      ],
    }
    const asked: string[] = []
    const copies = await freshCopies(
      step,
      dir,
      join(dir, 'run'),
      () => ++n,
      async (u, real) => {
        asked.push(`${u.picker ?? 'photos'} ${real}`)
        return u.picker === 'files' && asked.length === 1
      },
    )
    const proofs = copies.get('proof.pdf') as string[]
    assert.match(proofs[0] as string, /run\/media\/\d+-1\/proof\.pdf$/)
    assert.match(proofs[1] as string, /run\/media\/\d+-2\.pdf$/)
    assert.equal(readFileSync(proofs[0] as string, 'utf8'), '%PDF-1.4')
    assert.match((copies.get('window.png') as string[])[0] as string, /\d+-3\.png$/)
    assert.deepEqual(asked, ['files proof.pdf', 'files proof.pdf', 'photos window.png'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a file outside the repo is copied from where the flow names it; one that is not there says what makes it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-media-'))
  const cache = mkdtempSync(join(tmpdir(), 'trazo-cache-'))
  try {
    writeFileSync(join(cache, 'photo-50mp.jpg'), 'jpg bytes')
    const upload = (file: string) => ({
      on: 'mobile',
      flow: 'f',
      index: 2,
      at: { file: 'f.flow.yaml', line: 1, col: 1 },
      do: [{ upload: { into: { id: 'photos-add' }, file } }],
    })
    const there = join(cache, 'photo-50mp.jpg')
    const copies = await freshCopies(upload(there), dir, join(dir, 'run'), () => 1)
    assert.equal(readFileSync(copies.get(there)?.[0] as string, 'utf8'), 'jpg bytes')
    const missing = join(cache, 'report-300mb.pdf')
    await assert.rejects(
      freshCopies(upload(missing), dir, join(dir, 'run'), () => 2),
      {
        message: `The file \`${missing}\` to upload is not there. A file kept outside the repo is made before the run: make it, or run what makes it in a backend step before this one (\`run:\`).`,
      },
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(cache, { recursive: true, force: true })
  }
})
