// `permissions:` on a flow (spec 6.4): the `launchApp` each relaunch sends, and the replay file's.
// A fake Maestro: no phone needed.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResolvedStep, TargetConfig } from '@trazo/format'
import { parse } from 'yaml'
import { launchApp } from '../src/compile.ts'
import { PhoneSession } from '../src/index.ts'
import type { Maestro } from '../src/mcp.ts'
import { DevicePrep } from '../src/prep.ts'

const launch = (permissions: Record<string, string>) => ({
  launchApp: { appId: 'dev.example', clearState: true, permissions },
})

test('launchApp: no permissions is every one allowed, as before', () => {
  assert.deepEqual(launchApp('dev.example', 'ios'), launch({ all: 'allow' }))
  assert.deepEqual(launchApp('dev.example', 'android', {}), launch({ all: 'allow' }))
})

test('launchApp: a flow value goes over `all: allow`; `unset` is passed as it is', () => {
  assert.deepEqual(
    launchApp('dev.example', 'android', { camera: 'unset', contacts: 'deny' }),
    launch({ all: 'allow', camera: 'unset', contacts: 'deny' }),
  )
})

// Silent if wrong on iOS: Maestro 2.13 throws on `location: deny`, which `simctl privacy` lacks.
test('launchApp: iOS location deny is never; allow is always; Android photos is medialibrary', () => {
  assert.deepEqual(
    launchApp('dev.example', 'ios', { location: 'deny', photos: 'deny' }),
    launch({ all: 'allow', location: 'never', photos: 'deny' }),
  )
  assert.deepEqual(
    launchApp('dev.example', 'ios', { location: 'allow' }),
    launch({ all: 'allow', location: 'always' }),
  )
  assert.deepEqual(
    launchApp('dev.example', 'android', { location: 'deny', photos: 'deny' }),
    launch({ all: 'allow', location: 'deny', medialibrary: 'deny' }),
  )
})

function session(platform: 'ios' | 'android') {
  const sent: string[] = []
  const maestro = {
    async run(yaml: string) {
      sent.push(yaml)
    },
    async inspect() {
      return JSON.stringify({ ui_schema: { platform }, elements: [] })
    },
    async close() {},
  } as unknown as Maestro
  const target: TargetConfig = { name: 'mobile', kind: 'app', ios: 'dev.example' }
  const s = new PhoneSession(maestro, {
    platform,
    device: 'DEVICE',
    appId: 'dev.example',
    target,
    profile: `${platform}-x`,
    log: () => {},
    saved: {},
    configDir: '/tmp',
    runDir: '/tmp',
    keychain: false,
    prep: new DevicePrep({ prepare: async () => {}, log: () => {}, now: () => 0 }),
  })
  return { s, sent }
}

const at = { file: 'p.flow.yaml', line: 1, col: 1 }
const tap = (flow: string): ResolvedStep => ({
  on: 'mobile',
  do: [{ tap: 'Next' }],
  flow,
  index: 1,
  at,
})
const commandsOf = (yaml: string) => parse(yaml.split('---\n')[1] ?? '') as unknown[]

test('each relaunch sends its own flow permissions, the next one the default; the replay file too', async () => {
  const { s, sent } = session('ios')
  await s.relaunch({ permissions: { contacts: 'deny', location: 'deny' } })
  await s.relaunch()
  assert.deepEqual(sent.map(commandsOf), [
    [launch({ all: 'allow', contacts: 'deny', location: 'never' })],
    [launch({ all: 'allow' })],
  ])
  const replay = s.replay([[tap('a')], [tap('b')]])
  assert.deepEqual(commandsOf(replay?.content ?? ''), [
    launch({ all: 'allow', contacts: 'deny', location: 'never' }),
    { tapOn: 'Next' },
    launch({ all: 'allow' }),
    { tapOn: 'Next' },
  ])
})
