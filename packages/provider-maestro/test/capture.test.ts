// `capture: false` (spec 6.4) in the phone provider: a failure never quotes the screen, and the
// replay file marks the step's commands. A fake Maestro: no phone needed.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResolvedStep, TargetConfig } from '@trazo/format'
import { parse } from 'yaml'
import { PhoneSession } from '../src/index.ts'
import type { Maestro } from '../src/mcp.ts'
import { DevicePrep } from '../src/prep.ts'
import { replayFlow, UNKEPT } from '../src/replay.ts'

// A contacts picker on screen, with a person's name in it.
const picker = JSON.stringify({
  ui_schema: { platform: 'ios' },
  elements: [
    { a11y: 'Contacts', rid: 'title' },
    { a11y: 'Ana Example', rid: 'name' },
  ],
})

function session() {
  const maestro = {
    async run() {},
    async inspect() {
      return picker
    },
    async close() {},
  } as unknown as Maestro
  const target: TargetConfig = { name: 'mobile', kind: 'app', ios: 'dev.example' }
  return new PhoneSession(maestro, {
    platform: 'ios',
    device: 'SIM',
    appId: 'dev.example',
    target,
    profile: 'ios-x',
    log: () => {},
    saved: {},
    configDir: '/tmp',
    runDir: '/tmp',
    keychain: false,
    prep: new DevicePrep({ prepare: async () => {}, log: () => {}, now: () => 0 }),
  })
}

const at = { file: 'c.flow.yaml', line: 1, col: 1 }
const reading = (capture?: false): ResolvedStep => ({
  on: 'mobile',
  flow: 'c',
  index: 2,
  at,
  ...(capture === false ? { capture } : {}),
  expect: [{ text: { of: { id: 'name' }, equals: 'Someone else' }, timeout: 0 }],
})

test('a failure of a capture: false step names the selector, never what the screen shows', async () => {
  const kept = await session().step(reading(), {})
  assert.match(kept.error ?? '', /reads "Ana Example"/)
  const unkept = await session().step(reading(false), {})
  assert.equal(unkept.ok, false)
  assert.ok(!(unkept.error ?? '').includes('Ana'), unkept.error)
  assert.match(unkept.error ?? '', /#name does not read "Someone else"/)
})

test('the replay file keeps a capture: false step, with a comment above its commands', () => {
  const steps: ResolvedStep[] = [
    { on: 'mobile', flow: 'c', index: 1, at, do: [{ tap: 'Chat' }] },
    {
      on: 'mobile',
      flow: 'c',
      index: 2,
      at,
      capture: false,
      do: [{ tap: 'Pick' }, { tap: 'Cancel' }],
    },
    { on: 'mobile', flow: 'c', index: 3, at, do: [{ tap: 'Send' }] },
  ]
  const yaml = replayFlow('dev.example', [steps], { platform: 'ios' })
  const body = yaml.split('---\n')[1] ?? ''
  const lines = body.split('\n')
  const comment = lines.indexOf(`# c, step 2: ${UNKEPT}`)
  assert.ok(comment > 0, body)
  assert.equal(lines[comment + 1], '- tapOn: Pick')
  assert.equal(lines.filter((l) => l.startsWith('# ')).length, 1)
  // Still one list of commands, as the run sent them.
  assert.deepEqual((parse(body) as unknown[]).slice(1), [
    { tapOn: 'Chat' },
    { tapOn: 'Pick' },
    { tapOn: 'Cancel' },
    { tapOn: 'Send' },
  ])
})
