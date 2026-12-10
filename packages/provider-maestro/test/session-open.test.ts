// `open:` on iOS: the session reads the screen for «Open in "<app>"?» and taps only when it shows,
// instead of Maestro's `when: visible`, which waits up to 7 s for an alert that never comes (speed
// spec 3.6). A fake Maestro and a fake clock: no phone needed.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResolvedStep, TargetConfig } from '@trazo/format'
import { parse } from 'yaml'
import { OPEN_IN_READ_MS, OPEN_IN_WAIT_MS, PhoneSession } from '../src/index.ts'
import type { Maestro } from '../src/mcp.ts'
import { DevicePrep } from '../src/prep.ts'

/** `reads`: the answer of each `inspect_screen` in turn; the last one repeats. */
function session(reads: (() => string)[]) {
  const sent: string[] = []
  let clock = 0
  let n = 0
  const maestro = {
    async run(yaml: string) {
      sent.push(yaml)
    },
    async inspect() {
      const read = reads[Math.min(n++, reads.length - 1)] as () => string
      return read()
    },
    async close() {},
  } as unknown as Maestro
  const prep = new DevicePrep({ prepare: async () => {}, log: () => {}, now: () => 0 })
  const target: TargetConfig = {
    name: 'mobile',
    kind: 'app',
    ios: 'dev.example',
    scheme: 'example',
  }
  const s = new PhoneSession(maestro, {
    platform: 'ios',
    device: 'SIM-UDID',
    appId: 'dev.example',
    target,
    profile: 'ios-x',
    log: () => {},
    saved: {},
    configDir: '/tmp',
    runDir: '/tmp',
    keychain: false,
    prep,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms
    },
  })
  return { s, sent, reads: () => n, clock: () => clock }
}

const at = { file: 'open.flow.yaml', line: 1, col: 1 }
const open: ResolvedStep = {
  on: 'mobile',
  open: '/requests/1001',
  do: [{ tap: 'Next' }],
  flow: 'open',
  index: 1,
  at,
}
const screen =
  (...texts: string[]) =>
  () =>
    JSON.stringify({ ui_schema: { platform: 'ios' }, elements: texts.map((a11y) => ({ a11y })) })
const app = screen('Request 1001', 'Next')
const alert = screen('Open in “Example”?', 'Cancel', 'Open')
const commandsOf = (yaml: string) => parse(yaml.split('---\n')[1] ?? '') as unknown[]

// Silent if wrong: Maestro's `when: visible` waited out its 7 s on every link with no alert.
test('no alert: openLink alone, no conditional wait, reads for 2 s at most', async () => {
  const { s, sent, reads, clock } = session([app])
  assert.equal((await s.step(open, {})).ok, true)
  assert.deepEqual(sent.map(commandsOf), [
    [{ openLink: 'example://requests/1001' }],
    [{ tapOn: 'Next' }],
  ])
  assert.ok(!sent.some((y) => y.includes('runFlow')))
  assert.equal(clock(), OPEN_IN_WAIT_MS)
  assert.equal(reads(), OPEN_IN_WAIT_MS / OPEN_IN_READ_MS + 1)
})

test('the alert on the first read or a later one: the answer joins the next call', async () => {
  for (const reads of [[alert], [app, app, alert]]) {
    const { s, sent } = session(reads)
    assert.equal((await s.step(open, {})).ok, true)
    assert.deepEqual(sent.map(commandsOf), [
      [{ openLink: 'example://requests/1001' }],
      [{ tapOn: 'Open|Abrir' }, { tapOn: 'Next' }],
    ])
  }
})

// Silent if wrong: an unanswered alert stays over the app and every step after it fails elsewhere.
test("a read that fails falls back to Maestro's conditional answer", async () => {
  const fails = () => {
    throw new Error('inspect_screen timed out')
  }
  for (const reads of [[fails], [app, fails]]) {
    const { s, sent } = session(reads)
    assert.equal((await s.step(open, {})).ok, true)
    assert.deepEqual(sent.map(commandsOf), [
      [{ openLink: 'example://requests/1001' }],
      [
        {
          runFlow: {
            when: { visible: 'Open in .+\\?|¿Abrir en .+\\?' },
            commands: [{ tapOn: 'Open|Abrir' }],
          },
        },
      ],
      [{ tapOn: 'Next' }],
    ])
  }
})

test("the replay file keeps Maestro's conditional answer: a replay is not timed", () => {
  const { s } = session([app])
  const replay = s.replay([[open]])?.content ?? ''
  assert.match(replay, /- openLink: example:\/\/requests\/1001\n- runFlow:\n {4}when:/)
})
