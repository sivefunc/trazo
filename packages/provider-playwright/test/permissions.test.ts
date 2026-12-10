// `permissions:` on the web (spec 6.4): what a flow's relaunch grants, and the replay script's.
// No browser: the mapping and the script's text only.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResolvedStep } from '@trazo/format'
import { browserPermissions } from '../src/permissions.ts'
import { replayScript } from '../src/replay.ts'

test('only allow grants; location is geolocation; names with no web meaning are skipped', () => {
  assert.deepEqual(browserPermissions(), { grant: [], skipped: [] })
  assert.deepEqual(
    browserPermissions({
      camera: 'allow',
      location: 'allow',
      microphone: 'deny',
      notifications: 'unset',
      contacts: 'allow',
      photos: 'deny',
    }),
    { grant: ['camera', 'geolocation'], skipped: ['contacts'] },
  )
})

const at = { file: 'p.flow.yaml', line: 1, col: 1 }
const tap = (flow: string): ResolvedStep => ({
  on: 'app',
  do: [{ tap: 'Next' }],
  flow,
  index: 1,
  at,
})

test('the replay script relaunches each flow with what its run granted, the next with nothing', () => {
  const script = replayScript([[tap('a')], [tap('b')]], {
    target: 'app',
    base: 'http://127.0.0.1:1',
    viewport: { width: 390, height: 844 },
    mobile: true,
    configDir: '/tmp',
    permissions: [['geolocation'], []],
  })
  assert.deepEqual(
    script.split('\n').filter((l) => l.trim().startsWith('await relaunch(')),
    ['  await relaunch(["geolocation"])', '  await relaunch()'],
  )
  assert.match(script, /newContext\(\{ viewport: .*, permissions \}\)/)
})
