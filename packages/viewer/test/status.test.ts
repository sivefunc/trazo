import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { computeChanges, type Shot, sinceAccepted } from '../src/model/changes.ts'
import type { Visit } from '../src/model/types.ts'

const shot = (run: string, image: string, status?: string): Shot => ({
  screen: 'mobile/b',
  profile: 'web-390',
  run,
  flow: 'f',
  step: 2,
  image,
  tree: `tree-${image}`,
  result: 'ok',
  ms: 1,
  ...(status ? { status } : {}),
  flowRun: Number(run.slice(1)),
  app: 'web-390',
  target: 'mobile',
  name: 'b',
  masks: [],
  replaces: [],
  platform: 'web',
})
const visit = (run: string): Visit => ({
  run,
  flow: 'f',
  profile: 'web-390',
  items: [{ target: 'mobile', screen: 'mobile/b', platform: 'web', result: 'ok', step: 2, ms: 1 }],
})
const input = (shots: Shot[]) => ({
  runs: ['r1', 'r2', 'r3'],
  shots,
  visits: ['r1', 'r2', 'r3'].map(visit),
  flowResult: () => 'ok',
  // Any diff would read the objects: none is needed when the loading capture is left out.
  load: async (hash: string): Promise<Uint8Array> => {
    throw new Error(`${hash} was diffed`)
  },
  dir: join(tmpdir(), 'trazo-no-store'),
  cache: false,
})

// Silent if wrong: a loading screen taken as the baseline, and the next good capture reported as
// a design change against it.
test('a loading, error or not-found capture is never a baseline: the captures around it are compared', async () => {
  for (const status of ['loading', 'error', 'not-found']) {
    const shots = [shot('r1', 'A'), shot('r2', 'L', status), shot('r3', 'A')]
    assert.deepEqual(await computeChanges(input(shots)), [])
  }
  // Another status is a capture like any other: it is compared.
  await assert.rejects(
    computeChanges(input([shot('r1', 'A'), shot('r2', 'E', 'empty-state'), shot('r3', 'A')])),
    /was diffed/,
  )
})

test('the newest capture compared with the accepted one skips a loading capture', async () => {
  const shots = [shot('r1', 'A'), shot('r2', 'A'), shot('r3', 'L', 'loading')]
  const accepted = [
    { screen: 'mobile/b', profile: 'web-390', image: 'A', tree: 'tree-A', run: 'r1' },
  ]
  assert.deepEqual(await sinceAccepted([], accepted, () => false, input(shots)), [])
})
