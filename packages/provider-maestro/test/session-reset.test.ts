// `start: reset` (speed spec 3.7) in a session with a fake Maestro, a fake `exec` and a fake clock. What a run
// cannot show: a reset that was never seen must fall back to the relaunch, or the flow starts on the flow
// before's app; and a reset that was seen must not relaunch too, or it saves nothing.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TargetConfig } from '@trazo/format'
import { parse } from 'yaml'
import {
  PhoneSession,
  RESET_GONE_MS,
  RESET_ID,
  RESET_POLL_MS,
  RESET_SHOW_MS,
} from '../src/index.ts'
import type { Maestro } from '../src/mcp.ts'
import { DevicePrep } from '../src/prep.ts'

/** `screens`: per read, whether the screen shows the reset element; the last one repeats. `readMs`: per read. */
function session(
  platform: 'ios' | 'android',
  screens: (boolean | 'open-in')[],
  resetLink?: string,
  readMs: (read: number) => number = () => 150,
  /** How long, in real time, a Maestro command takes: its event is kept when it ends. */
  runMs = 0,
) {
  const events: string[] = []
  const logs: string[] = []
  let clock = 0
  let shown = 0
  const maestro = {
    async run(yaml: string) {
      if (runMs && !yaml.includes('launchApp')) await new Promise((r) => setTimeout(r, runMs))
      events.push(`maestro ${JSON.stringify(parse(yaml.split('---\n')[1] ?? ''))}`)
    },
    async inspect() {
      clock += readMs(shown) // a read takes time
      const marked = screens[Math.min(shown++, screens.length - 1)] ?? false
      const elements =
        marked === 'open-in'
          ? [{ a11y: 'Open in “Example”?' }]
          : [{ a11y: 'Home' }, ...(marked ? [{ rid: RESET_ID }] : [])]
      return JSON.stringify({ ui_schema: { platform }, elements })
    },
    async close() {},
  } as unknown as Maestro
  const exec = async (cmd: string, args: string[]) => {
    events.push(`${cmd} ${args.join(' ')}`)
    return ''
  }
  const target: TargetConfig = {
    name: 'mobile',
    kind: 'app',
    [platform]: 'dev.example',
    scheme: 'example',
    ...(resetLink ? { resetLink } : {}),
  }
  const s = new PhoneSession(maestro, {
    platform,
    device: platform === 'ios' ? 'SIM-1' : 'EMU-1',
    appId: 'dev.example',
    target,
    profile: `${platform}-x`,
    log: (line) => logs.push(line),
    saved: {},
    configDir: '/tmp',
    runDir: '/tmp',
    keychain: false,
    prep: new DevicePrep({ prepare: async () => {}, log: () => {}, now: () => 0 }),
    now: () => clock,
    sleep: async (ms) => {
      clock += ms
    },
    exec,
  })
  return { s, events, logs }
}

const launched = (events: string[]) => events.filter((e) => e.includes('launchApp')).length

test('a reset that shows and goes replaces the relaunch, on both phones', async () => {
  for (const platform of ['ios', 'android'] as const) {
    const { s, events, logs } = session(platform, [false, true, true, false], '/test/reset')
    await s.relaunch({ reset: true })
    assert.equal(launched(events), 0, platform)
    assert.deepEqual(
      events,
      [
        platform === 'ios'
          ? 'xcrun simctl openurl SIM-1 example://test/reset'
          : "adb -s EMU-1 shell am start -a android.intent.action.VIEW -d 'example://test/reset' dev.example",
      ],
      platform,
    )
    assert.match(logs.join('\n'), /reset in place in \d+ ms/)
  }
})

test('a reset never seen relaunches the app; so does a flow without a reset link or a reset asked', async () => {
  const unseen = session('ios', [false], '/test/reset')
  await unseen.s.relaunch({ reset: true })
  assert.equal(launched(unseen.events), 1)
  assert.match(
    unseen.logs.join('\n'),
    new RegExp(
      `reset in place did not happen \\(\`${RESET_ID}\` did not show within ${RESET_SHOW_MS / 1000} s\\); relaunching`,
    ),
  )
  // Shown but never gone: the app did not reload.
  const stuck = session('android', [true], '/test/reset')
  await stuck.s.relaunch({ reset: true })
  assert.equal(launched(stuck.events), 1)
  assert.match(stuck.logs.join('\n'), /was still on the screen after 10 s\); relaunching/)
  const noLink = session('ios', [true, false])
  await noLink.s.relaunch({ reset: true })
  assert.equal(launched(noLink.events), 1)
  assert.equal(noLink.events.length, 1)
  const notAsked = session('ios', [true, false], '/test/reset')
  await notAsked.s.relaunch()
  assert.equal(notAsked.events.filter((e) => e.includes('openurl')).length, 0)
  assert.equal(launched(notAsked.events), 1)
})

test('iOS asks «Open in …?» when the app was not in front: answered, the reset goes on', async () => {
  const { s, events } = session('ios', [false, 'open-in', true, false], '/test/reset')
  await s.relaunch({ reset: true })
  assert.equal(launched(events), 0)
  assert.equal(events.filter((e) => e.includes('tapOn')).length, 1)
})

test('a read that answers past its wait counts as not seen: the reset relaunches', async () => {
  // The reset element, seen only by a read that came back after the 3 s wait to show.
  const lateShow = session('ios', [true, false], '/test/reset', () => RESET_SHOW_MS + 500)
  await lateShow.s.relaunch({ reset: true })
  assert.equal(launched(lateShow.events), 1)
  assert.match(lateShow.logs.join('\n'), /did not show within/)
  // Gone, but only by a read that came back after the 10 s wait to go.
  const lateGone = session('android', [true, false], '/test/reset', (i) => (i === 0 ? 150 : 10_500))
  await lateGone.s.relaunch({ reset: true })
  assert.equal(launched(lateGone.events), 1)
  assert.match(lateGone.logs.join('\n'), /was still on the screen after 10 s/)
})

test('a reset given up while «Open in …?» is being answered relaunches only once the answer is done', async () => {
  // The question shows on the second look, 5 ms before the wait to show ends; answering takes 100 ms.
  const { s, events } = session(
    'ios',
    [false, 'open-in', false],
    '/test/reset',
    (i) => (i === 0 ? RESET_SHOW_MS - 5 - RESET_POLL_MS : 0),
    100,
  )
  await s.relaunch({ reset: true })
  const answer = events.findIndex((e) => e.includes('tapOn'))
  const launch = events.findIndex((e) => e.includes('launchApp'))
  assert.ok(answer >= 0 && launch > answer, events.join('\n'))
})

test('a look that answers exactly at the end of its wait answers no «Open in …?»', async () => {
  const { s, events } = session('ios', ['open-in', false], '/test/reset', () => RESET_SHOW_MS)
  await s.relaunch({ reset: true })
  assert.equal(events.filter((e) => e.includes('tapOn')).length, 0, events.join('\n'))
  assert.equal(events.filter((e) => e.includes('launchApp')).length, 1)
})

test('a look that comes back exactly when the wait to go ends, with the reset still up, relaunches', async () => {
  const { s, events } = session('android', [true, true], '/test/reset', (i) =>
    i === 0 ? 150 : RESET_GONE_MS,
  )
  await s.relaunch({ reset: true })
  assert.equal(events.filter((e) => e.includes('launchApp')).length, 1, events.join('\n'))
})
