import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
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
  store.accept(row('new', '2026-12-03T00:00:00.000Z'))
  assert.equal(store.unaccept('mobile', 'home', 'web-390', ['new']), 1)
  assert.equal(store.accepted('mobile', 'home', 'web-390')?.at, '2026-12-02T00:00:00.000Z')
  assert.equal(store.unaccept('mobile', 'home', 'web-390', ['new']), 1)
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
