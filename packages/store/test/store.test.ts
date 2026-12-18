import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { webpOf } from '../src/images.ts'
import { openStore, processAlive, runState } from '../src/index.ts'
import { parseEtime } from '../src/state.ts'

const dir = mkdtempSync(join(tmpdir(), 'trazo-store-'))
after(() => rmSync(dir, { recursive: true, force: true }))

const files = (d: string): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)],
  )

test('the same bytes give one file and one hash', () => {
  const store = openStore(join(dir, 'a'))
  const bytes = new TextEncoder().encode('{"role":"group","children":[]}\n')
  const one = store.put(bytes, 'json')
  const two = store.put(new Uint8Array(bytes), 'json')
  assert.equal(one, two)
  assert.match(one, /^[0-9a-f]{64}$/)
  const objects = files(join(dir, 'a', 'objects'))
  assert.equal(objects.length, 1)
  assert.equal(objects[0], store.path(one, 'json'))
  assert.equal(readFileSync(store.path(one, 'json'), 'utf8'), '{"role":"group","children":[]}\n')
  assert.notEqual(store.put(new TextEncoder().encode('other'), 'json'), one)
  store.close()
})

// A few colors, and a see-through pixel whose own color an encoder may drop.
const raw = Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 1, 2, 3, 0, 250, 251, 252, 255])
const image = { raw: { width: 2, height: 2, channels: 4 as const } }
const p3Png = async () =>
  new Uint8Array(await sharp(raw, image).withIccProfile('p3').png().toBuffer())
const plainPng = async () => new Uint8Array(await sharp(raw, image).png().toBuffer())

test('a screenshot is kept as WebP with the same pixels, named by the PNG it came as', async () => {
  const store = openStore(join(dir, 'webp'))
  const bytes = await plainPng()
  const hash = await store.putImage(bytes)
  assert.equal(hash, createHash('sha256').update(bytes).digest('hex'))
  assert.equal(store.imagePath(hash), store.path(hash, 'webp'))
  assert.deepEqual(await sharp(store.read(hash)).raw().toBuffer(), raw)
  assert.ok(await webpOf(bytes))
  store.close()
})

test('keepImage: the PNG is there at once, the WebP once flushed, and the PNG goes only then', async () => {
  const store = openStore(join(dir, 'keep'))
  const bytes = await plainPng()
  const hash = store.keepImage(bytes)
  assert.equal(hash, createHash('sha256').update(bytes).digest('hex'))
  // Before the flush a reader gets the PNG, whole.
  assert.equal(store.imagePath(hash), store.path(hash, 'png'))
  assert.deepEqual(readFileSync(store.imagePath(hash)), Buffer.from(bytes))
  // The same screenshot again while its WebP is pending is not written twice.
  assert.equal(store.keepImage(new Uint8Array(bytes)), hash)
  await store.flushImages()
  assert.equal(store.imagePath(hash), store.path(hash, 'webp'))
  assert.equal(existsSync(store.path(hash, 'png')), false)
  assert.deepEqual(await sharp(store.read(hash)).raw().toBuffer(), raw)
  // A PNG WebP would change stays one, with nothing left to flush.
  const p3 = await p3Png()
  const kept = store.keepImage(p3)
  await store.flushImages()
  assert.equal(store.imagePath(kept), store.path(kept, 'png'))
  store.close()
})

test('a PNG from before WebP is read as it is, and the same screenshot is not kept twice', async () => {
  const store = openStore(join(dir, 'png'))
  const bytes = await plainPng()
  const hash = store.put(bytes, 'png')
  assert.equal(store.imagePath(hash), store.path(hash, 'png'))
  assert.equal(await store.putImage(bytes), hash)
  assert.equal(existsSync(store.path(hash, 'webp')), false)
  assert.deepEqual(store.read(hash), Buffer.from(bytes))
  store.close()
})

/** The PNG with a text chunk right after its header (8 bytes of signature, 25 of IHDR). */
const withText = (png: Uint8Array, text: string) => {
  const body = Buffer.from(`tEXt${text}`, 'latin1')
  const chunk = Buffer.alloc(body.length + 8)
  chunk.writeUInt32BE(body.length - 4)
  body.copy(chunk, 4)
  chunk.writeUInt32BE(crc32(body), body.length + 4)
  return new Uint8Array(Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]))
}

test('a PNG that WebP would change, or cannot hold, stays a PNG', async () => {
  const store = openStore(join(dir, 'kept'))
  const tall = { create: { width: 2, height: 16384, channels: 3 as const, background: '#fff' } }
  for (const [why, bytes] of [
    ['a color profile', await p3Png()],
    ['a color profile after a text that says IDAT', withText(await p3Png(), 'Comment\0IDAT')],
    ['a side over 16383 px', new Uint8Array(await sharp(tall).png().toBuffer())],
  ] as const) {
    const hash = await store.putImage(bytes)
    assert.equal(store.imagePath(hash), store.path(hash, 'png'), why)
    assert.deepEqual(store.read(hash), Buffer.from(bytes), why)
    assert.equal(await webpOf(bytes), undefined, why)
  }
  store.close()
})

test('a step without a screen is stored but makes no screen; reopening keeps the rows', () => {
  const path = join(dir, 'b')
  const store = openStore(path)
  store.createRun({ id: 'r1', started: '2026-03-02T15:00:00Z', machine: 'm', platform: 'ios' })
  store.addCommit('r1', { repo: 'sample', commit: 'abc', branch: 'main', dirty: false })
  const fr = store.addFlowRun('r1', { name: 'new-request', hash: 'h' })
  const base = { flow: 'new-request', target: 'mobile', platform: 'ios', ms: 10 } as const
  store.addStep(fr, { ...base, index: 1, screen: 'home', profile: 'ios-x', result: 'ok' })
  store.addStep(fr, { ...base, index: 2, profile: 'ios-x', result: 'ok', image: 'abc' }) // only: step
  store.addStep(fr, { ...base, index: 3, screen: 'new-photos', profile: 'ios-x', result: 'failed' })
  store.finishFlowRun(fr, 'failed')
  store.finishRun('r1', 'failed', '2026-03-02T15:01:00Z')
  assert.deepEqual(
    store.screens().map((s) => s.name),
    ['home'],
  )
  store.close()

  const again = openStore(path)
  assert.equal(again.runs()[0]?.result, 'failed')
  const steps = again.steps('r1')
  assert.deepEqual(
    steps.map((s) => [s.index, s.screen, s.result]),
    [
      [1, 'home', 'ok'],
      [2, null, 'ok'],
      [3, 'new-photos', 'failed'],
    ],
  )
  assert.equal(steps[1]?.image, 'abc')
  assert.equal(again.screens().length, 1)
  again.close()
})

test('undoing an acceptance removes only the newest one of those images', () => {
  const store = openStore(join(dir, 'unaccept'))
  const row = (image: string, at: string) => ({
    target: 'mobile',
    screen: 'home',
    profile: 'web-390',
    image,
    tree: null,
    acceptedBy: 'person',
    at,
    note: null,
  })
  store.accept(row('old', '2026-12-01T00:00:00.000Z'))
  store.accept(row('new', '2026-12-02T00:00:00.000Z'))
  store.accept(row('other', '2026-12-03T00:00:00.000Z'))
  store.accept(row('new', '2026-12-04T00:00:00.000Z'))
  assert.equal(store.unaccept('mobile', 'home', 'web-390', ['new']), 1)
  assert.equal(store.accepted('mobile', 'home', 'web-390')?.image, 'other')
  assert.equal(store.unaccept('mobile', 'home', 'web-390', ['new']), 1)
  assert.equal(store.accepted('mobile', 'home', 'web-390')?.image, 'other')
  assert.equal(store.unaccept('mobile', 'home', 'web-390', ['other']), 1)
  assert.equal(store.accepted('mobile', 'home', 'web-390')?.image, 'old')
  assert.equal(store.unaccept('mobile', 'home', 'web-390', ['new']), 0)
  assert.equal(store.unaccept('mobile', 'home', 'web-390', []), 0)
  store.close()
})

test('a run whose process is gone reads interrupted, with its flow; a live one reads running', () => {
  const path = join(dir, 'state')
  const store = openStore(path)
  // A finished child: its pid is free again (or reused by a later process, which started after).
  const gone = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], {
    encoding: 'utf8',
  })
  const deadPid = Number(gone.stdout)
  const now = new Date().toISOString()
  store.createRun({ id: 'dead', started: now, machine: 'm', platform: 'web', pid: deadPid })
  store.createRun({ id: 'live', started: now, machine: 'm', platform: 'web', pid: process.pid })
  store.createRun({ id: 'old', started: now, machine: 'm', platform: 'web' }) // before pids
  store.createRun({ id: 'signal', started: now, machine: 'm', platform: 'web', pid: deadPid })
  const fd = store.addFlowRun('dead', { name: 'f', hash: 'h' })
  store.addStep(fd, { flow: 'f', index: 1, target: 'mobile', platform: 'web', result: 'ok', ms: 1 })
  store.addFlowRun('live', { name: 'f', hash: 'h' })
  const fs = store.addFlowRun('signal', { name: 'f', hash: 'h' })
  store.finishFlowRun(fs, 'interrupted')
  store.finishRun('signal', 'interrupted', now)

  assert.equal(store.run('dead')?.result, 'interrupted')
  assert.deepEqual(
    store.flowRuns('dead').map((f) => f.result),
    ['interrupted'],
  )
  assert.equal(store.steps('dead').length, 1)
  assert.equal(store.run('live')?.result, 'running')
  assert.deepEqual(
    store.flowRuns('live').map((f) => f.result),
    ['running'],
  )
  assert.equal(store.run('old')?.result, 'interrupted')
  assert.equal(store.run('signal')?.result, 'interrupted')
  assert.equal(store.run('signal')?.finished, now)
  assert.ok(store.runs().every((r) => r.result !== null))
  store.close()
})

test('runState: a pid reused by a process that started after the run is not the run', () => {
  const r = { result: null, pid: 42, started: '2026-12-08T12:00:00.000Z' }
  assert.equal(
    runState(r, () => true),
    'running',
  )
  assert.equal(
    runState(r, () => false),
    'interrupted',
  )
  assert.equal(runState({ ...r, result: 'ok' }), 'ok')
  // The test runner (this process's parent) started before now, so a run started now may be its;
  // a run started in 2000 cannot be: that pid was reused.
  assert.equal(processAlive(process.ppid, new Date().toISOString()), true)
  assert.equal(processAlive(process.ppid, '2000-01-01T00:00:00.000Z'), false)
  assert.deepEqual(['01:02', '1:02:03', '2-01:02:03', 'x'].map(parseEtime), [
    62,
    3723,
    176523,
    undefined,
  ])
})

test('a store made before runs kept a pid gets the column, and its open runs read interrupted', () => {
  const path = join(dir, 'migrate')
  mkdirSync(path, { recursive: true })
  const db = new DatabaseSync(join(path, 'store.sqlite'))
  db.exec(`CREATE TABLE runs (id TEXT PRIMARY KEY, started TEXT NOT NULL, finished TEXT,
    machine TEXT NOT NULL, platform TEXT NOT NULL, result TEXT)`)
  db.prepare('INSERT INTO runs (id, started, machine, platform) VALUES (?, ?, ?, ?)').run(
    'o2yb',
    '2026-12-08T12:14:48.456Z',
    'm',
    'android',
  )
  db.close()
  const store = openStore(path)
  assert.equal(store.run('o2yb')?.result, 'interrupted')
  assert.equal(store.run('o2yb')?.pid, null)
  store.close()
})

test('accepting several screens is all or nothing; undoing them removes all', () => {
  const store = openStore(join(dir, 'accept-all'))
  const row = (screen: string, image: string) => ({
    target: 'mobile',
    screen,
    profile: 'web-390',
    image,
    tree: null,
    acceptedBy: 'person',
    at: '2026-12-08T00:00:00.000Z',
    note: null,
  })
  // The second row breaks a NOT NULL rule halfway: the first must not stay.
  assert.throws(() =>
    store.acceptAll([
      row('phone', 'p1'),
      { ...row('email', 'e1'), image: null as unknown as string },
    ]),
  )
  assert.equal(store.accepted('mobile', 'phone', 'web-390'), undefined)

  store.acceptAll([row('phone', 'p1'), row('email', 'e1')])
  assert.equal(store.accepted('mobile', 'phone', 'web-390')?.image, 'p1')
  assert.equal(store.accepted('mobile', 'email', 'web-390')?.image, 'e1')
  // Accepting again does not double a row, so one undo clears it.
  store.acceptAll([row('phone', 'p1'), row('email', 'e1')])
  const parts = [
    { target: 'mobile', screen: 'phone', profile: 'web-390', images: ['p1'] },
    { target: 'mobile', screen: 'email', profile: 'web-390', images: ['e1'] },
  ]
  assert.equal(store.unacceptAll(parts), 2)
  assert.equal(store.accepted('mobile', 'phone', 'web-390'), undefined)
  assert.equal(store.accepted('mobile', 'email', 'web-390'), undefined)
  assert.equal(store.unacceptAll(parts), 0)
  store.close()
})

test("an acceptance keeps its run; undo with a run takes that run's row, not an older one", () => {
  const store = openStore(join(dir, 'accept-run'))
  const row = (image: string, run: string | null, at: string) => ({
    target: 'mobile',
    screen: 'home',
    profile: 'web-390',
    image,
    tree: null,
    acceptedBy: 'person',
    at,
    note: null,
    run,
  })
  // A → B accepted from run 2; later the same look B comes back in run 4 and is accepted again.
  store.accept(row('B', 'run-2', '2026-12-01T00:00:00.000Z'))
  store.accept(row('B', 'run-4', '2026-12-02T00:00:00.000Z'))
  assert.equal(store.accepted('mobile', 'home', 'web-390')?.run, 'run-4')
  assert.equal(store.unaccept('mobile', 'home', 'web-390', ['B'], 'run-2'), 1)
  assert.equal(store.accepted('mobile', 'home', 'web-390')?.run, 'run-4')
  assert.equal(store.unaccept('mobile', 'home', 'web-390', ['B'], 'run-2'), 0)
  store.close()
})

test('a write waits for another process that holds the write lock', async () => {
  const path = join(dir, 'busy')
  const store = openStore(path)
  store.createRun({ id: 'r1', started: '2026-03-02T15:00:00Z', machine: 'm', platform: 'ios' })
  // Another process takes the write lock and keeps it for 400 ms, as a run writing its steps does.
  const holder = spawn(
    process.execPath,
    [
      '-e',
      `const { DatabaseSync } = require('node:sqlite')
       const db = new DatabaseSync(${JSON.stringify(join(path, 'store.sqlite'))})
       db.exec('BEGIN IMMEDIATE')
       db.exec("UPDATE runs SET machine = 'other' WHERE id = 'r1'")
       console.log('locked')
       Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400)
       db.exec('COMMIT')`,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const exited = new Promise((r) => holder.on('exit', r))
  await new Promise<void>((r) => holder.stdout.once('data', () => r()))
  const t = Date.now()
  store.addLabel({
    target: 'mobile',
    screen: 'home',
    profile: 'ios-x',
    runA: 'r0',
    runB: 'r1',
    verdict: 'intended',
    reason: 'written while the run held the lock',
    labeledBy: 'agent',
    at: '2026-03-02T15:01:00Z',
  })
  assert.ok(Date.now() - t >= 100, 'the label waited for the lock')
  assert.equal(store.labels('mobile', 'home').length, 1)
  await exited
  store.close()
})

test('a store made before capture statuses gets the column, and its steps read ok', () => {
  const path = join(dir, 'migrate-status')
  const old = openStore(path)
  old.createRun({ id: 'r1', started: '2026-12-08T12:00:00.000Z', machine: 'm', platform: 'web' })
  const fr = old.addFlowRun('r1', { name: 'f', hash: 'h' })
  old.addStep(fr, {
    flow: 'f',
    index: 1,
    target: 'mobile',
    platform: 'web',
    profile: 'web-390',
    screen: 'home',
    image: 'i',
    tree: 't',
    result: 'ok',
    ms: 1,
  })
  old.close()
  // As the store was before the column existed.
  const db = new DatabaseSync(join(path, 'store.sqlite'))
  db.exec('ALTER TABLE steps DROP COLUMN status')
  db.close()
  const store = openStore(path)
  assert.equal(store.steps('r1')[0]?.status, 'ok')
  store.addStep(fr, {
    flow: 'f',
    index: 2,
    target: 'mobile',
    platform: 'web',
    profile: 'web-390',
    screen: 'home',
    image: 'j',
    tree: 't',
    result: 'ok',
    ms: 1,
    status: 'loading',
  })
  store.addStep(fr, {
    flow: 'f',
    index: 3,
    target: 'mobile',
    platform: 'web',
    profile: 'web-390',
    screen: 'home',
    image: 'k',
    tree: 't',
    result: 'ok',
    ms: 1,
    status: 'ok',
  })
  assert.deepEqual(
    store.steps('r1').map((s) => s.status),
    ['ok', 'loading', 'ok'],
  )
  store.close()
})

test('an accepted row keeps its landmarks; a row from before the column has none', () => {
  const path = join(dir, 'migrate-landmarks')
  const old = openStore(path)
  const row = {
    target: 'mobile',
    screen: 'home',
    profile: 'web-390',
    image: 'i',
    tree: 't',
    acceptedBy: 'person',
    at: '2026-12-08T00:00:00.000Z',
    note: null,
    run: 'r1',
  }
  old.accept(row)
  old.close()
  const db = new DatabaseSync(join(path, 'store.sqlite'))
  db.exec('ALTER TABLE accepted DROP COLUMN landmarks')
  db.close()
  const store = openStore(path)
  assert.equal(store.accepted('mobile', 'home', 'web-390')?.landmarks, null)
  store.accept({
    ...row,
    image: 'j',
    run: 'r2',
    at: '2026-12-08T01:00:00.000Z',
    landmarks: [{ id: 'home-new' }, 'My requests'],
  })
  assert.deepEqual(store.accepted('mobile', 'home', 'web-390')?.landmarks, [
    { id: 'home-new' },
    'My requests',
  ])
  store.close()
})

// Silent if wrong (review nit 12): a screen accepted before landmarks were kept never gets any
// when the same capture is accepted again, and its runs check nothing.
test('accepting the same capture again gives a row with no landmarks the new ones, in place', () => {
  const store = openStore(join(dir, 'reaccept-landmarks'))
  const row = {
    target: 'mobile',
    screen: 'home',
    profile: 'web-390',
    image: 'i',
    tree: 't',
    acceptedBy: 'person',
    at: '2026-12-08T00:00:00.000Z',
    note: null,
    run: 'r1',
  }
  store.accept(row)
  store.accept({ ...row, at: '2026-12-09T00:00:00.000Z', landmarks: [{ id: 'a' }, 'B'] })
  const now = store.accepted('mobile', 'home', 'web-390')
  assert.deepEqual([now?.at, now?.landmarks], ['2026-12-08T00:00:00.000Z', [{ id: 'a' }, 'B']])
  // Landmarks a person's accept already kept are not replaced.
  store.accept({ ...row, landmarks: [{ id: 'c' }, 'D'] })
  assert.deepEqual(store.accepted('mobile', 'home', 'web-390')?.landmarks, [{ id: 'a' }, 'B'])
  store.close()
})
