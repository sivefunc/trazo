import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { openStore } from '../src/index.ts'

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
