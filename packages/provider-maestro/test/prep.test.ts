// Device prep after every relaunch, with a fake Maestro and a fake device: no phone needed.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TargetConfig } from '@trazo/format'
import { PhoneSession } from '../src/index.ts'
import type { Maestro } from '../src/mcp.ts'
import { DevicePrep } from '../src/prep.ts'

function session(prep: DevicePrep) {
  const sent: string[] = []
  const maestro = {
    async run(yaml: string) {
      sent.push(yaml)
    },
    async inspect() {
      return { elements: [] }
    },
    async close() {},
  } as unknown as Maestro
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

// Silent if wrong: a relaunch that brings the live status bar back, and every capture after it
// differing by the clock.
test('the prep runs at the start and again after each relaunch, not twice in one second', async () => {
  let ms = 1_000
  let preps = 0
  const prep = new DevicePrep({
    prepare: async () => {
      preps++
    },
    log: () => {},
    now: () => ms,
  })
  await prep.again() // the session start
  const { s, sent } = session(prep)
  ms = 1_400 // the first flow's relaunch, in the same second as the start: skipped
  await s.relaunch()
  ms = 9_000 // a flow later
  await s.relaunch()
  ms = 15_000
  await s.relaunch()
  assert.equal(sent.length, 3)
  assert.ok(sent.every((y) => y.includes('clearState: true')))
  assert.equal(preps, 3)
  assert.equal(prep.count, 3)
})

test('before a capture, a lost status bar override is set again and said once', async () => {
  let ms = 0
  let holds = true
  let preps = 0
  const lines: string[] = []
  const prep = new DevicePrep({
    prepare: async () => {
      preps++
      holds = true
    },
    holds: async () => holds,
    log: (l) => lines.push(l),
    now: () => ms,
  })
  await prep.again()
  await prep.beforeCapture()
  assert.equal(preps, 1)
  holds = false
  await prep.beforeCapture() // in the same second as the last prep: it runs anyway
  holds = false
  ms = 5_000
  await prep.beforeCapture()
  assert.equal(preps, 3)
  assert.equal(lines.length, 1)
})

// Silent if wrong: Ctrl-C during a relaunch's prep, `stop` restores the device, and
// the prep still in flight sets its values again after the restore.
test('closing waits for the prep in flight, and no prep runs after it', async () => {
  const events: string[] = []
  let finish = () => {}
  let calls = 0
  const prep = new DevicePrep({
    async prepare() {
      calls++
      events.push('prep start')
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      events.push('prep end')
    },
    log: () => {},
    now: () => calls * 2000, // never the same second
  })
  const inFlight = prep.again()
  const closed = prep.close().then(() => events.push('closed'))
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(events, ['prep start'])
  finish()
  await Promise.all([inFlight, closed])
  assert.deepEqual(events, ['prep start', 'prep end', 'closed'])
  await prep.again()
  await prep.beforeCapture()
  assert.equal(calls, 1)
})
