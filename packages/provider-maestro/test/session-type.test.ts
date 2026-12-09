// `type` on a phone: how many characters the session erases before typing, from what the field
// shows. A fake Maestro: no phone needed.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResolvedStep, TargetConfig } from '@trazo/format'
import { PhoneSession } from '../src/index.ts'
import type { Maestro } from '../src/mcp.ts'
import { DevicePrep } from '../src/prep.ts'

function session(inspect: () => Promise<string>) {
  const sent: string[] = []
  const maestro = {
    async run(yaml: string) {
      sent.push(yaml)
    },
    inspect,
    async close() {},
  } as unknown as Maestro
  const prep = new DevicePrep({ prepare: async () => {}, log: () => {}, now: () => 0 })
  const target: TargetConfig = { name: 'mobile', kind: 'app', android: 'dev.example' }
  const s = new PhoneSession(maestro, {
    platform: 'android',
    device: 'emulator-5554',
    appId: 'dev.example',
    target,
    profile: 'android-x',
    log: () => {},
    saved: {},
    configDir: '/tmp',
    runDir: '/tmp',
    keychain: false,
    prep,
  })
  return { s, sent }
}

const step = (id: string): ResolvedStep => ({
  on: 'mobile',
  do: [{ type: { into: { id }, text: 'Ana' } }],
  flow: 'register',
  index: 1,
})

const screen = (elements: unknown[]) =>
  JSON.stringify({ ui_schema: { platform: 'android' }, elements })

/** The `charactersToErase` of each erase sent, in order. */
const erased = (sent: string[]) =>
  sent.flatMap((y) => [...y.matchAll(/charactersToErase: (\d+)/g)].map((m) => Number(m[1])))

// Silent if wrong: erasing too little leaves old text before the new one, and the field reads
// wrong only on screens that start filled; erasing a fixed 500 made an Android run 2.5 times longer.
test('type erases what the field shows, nothing when it is empty, 500 when it cannot tell', async () => {
  const name = 'name'
  const filled = session(async () =>
    screen([{ rid: name, cls: 'android.widget.EditText', txt: 'Old text' }]),
  )
  assert.equal((await filled.s.step(step(name), {})).ok, true)
  assert.deepEqual(erased(filled.sent), [8])
  assert.ok(filled.sent.some((y) => y.includes('inputText: Ana')))

  const empty = session(async () => screen([{ rid: name, cls: 'android.widget.EditText' }]))
  assert.equal((await empty.s.step(step(name), {})).ok, true)
  assert.deepEqual(erased(empty.sent), [])

  // The field is not on the screen read: Maestro may still find it, so the fixed count.
  const missing = session(async () => screen([{ rid: 'other', txt: 'Something' }]))
  assert.equal((await missing.s.step(step(name), {})).ok, true)
  assert.deepEqual(erased(missing.sent), [500])

  // The screen cannot be read at all.
  const unreadable = session(async () => {
    throw new Error('inspect_screen timed out')
  })
  assert.equal((await unreadable.s.step(step(name), {})).ok, true)
  assert.deepEqual(erased(unreadable.sent), [500])
})
