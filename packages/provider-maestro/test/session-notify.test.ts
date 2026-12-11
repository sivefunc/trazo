// `notify` and `tapNotification` in a session with a fake Maestro, a fake `exec` (for `xcrun` and
// `adb`) and a fake clock: no phone, no simulator. The order of what reaches the device is the
// part a run cannot show: a push before the app left the screen, or `force-stop` instead of
// `am kill`, still taps a notification, just not the one meant.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Action, ResolvedStep, TargetConfig } from '@trazo/format'
import sharp from 'sharp'
import { parse } from 'yaml'
import {
  BANNER_DROP_MS,
  BANNER_POLL_MS,
  BANNER_SETTLE_MS,
  BANNER_WAIT_MS,
  KILL_WAIT_MS,
  POST_WAIT_MS,
  REOPEN_AFTER_MS,
  PhoneSession,
  postedCount,
  postedRecords,
} from '../src/index.ts'
import type { Maestro } from '../src/mcp.ts'
import { DevicePrep } from '../src/prep.ts'

const runDir = mkdtempSync(join(tmpdir(), 'trazo-notify-'))
after(() => rmSync(runDir, { recursive: true, force: true }))

const record = (id: number) =>
  `  NotificationRecord(0x0${id}: pkg=dev.example user=UserHandle{0} id=${id} tag=null importance=4`

interface Device {
  /** Android: how many notifications `dumpsys` shows, read by read; the last one repeats. */
  posted?: number[]
  /** Android, instead of `posted`: the records' addresses `dumpsys` shows, read by read; the last one repeats. */
  records?: number[][]
  /** Android: what `pidof` prints, read by read; the last one repeats. */
  pids?: string[]
  /** A Maestro call that fails, by a word in its YAML. */
  failOn?: string
  /**
   * iOS: what each screenshot shows, read by read; the last one repeats. Left out, the screen cannot
   * be read, and the tap goes blind to where the banner drops.
   */
  screens?: ('home' | 'banner')[]
}

// A home screen, and the same with a banner across the band under the status bar (6 % to 16 % of
// the height): what `bannerBand` compares.
const home = await sharp({ create: { width: 100, height: 200, channels: 3, background: { r: 90, g: 80, b: 70 } } })
  .png()
  .toBuffer()
const banner = await sharp(home)
  .composite([
    {
      input: { create: { width: 84, height: 20, channels: 3, background: { r: 240, g: 240, b: 240 } } },
      left: 8,
      top: 12,
    },
  ])
  .png()
  .toBuffer()

/** Every call that reaches the device, Maestro's and the shell's, in order, with the fake clock. */
function session(platform: 'ios' | 'android', device: Device = {}) {
  const events: string[] = []
  let clock = 0
  let reads = 0
  let pidReads = 0
  let shots = 0
  let prepared = 0
  const maestro = {
    async run(yaml: string) {
      events.push(`maestro@${clock} ${JSON.stringify(parse(yaml.split('---\n')[1] ?? ''))}`)
      if (device.failOn && yaml.includes(device.failOn))
        throw new Error('Element not found: Text matching regex: .*Hello.*')
    },
    inspect: async () => '{}',
    async close() {},
  } as unknown as Maestro
  const exec = async (cmd: string, args: string[]) => {
    events.push(`${cmd}@${clock} ${args.join(' ')}`)
    const shell = args[3] ?? ''
    if (shell.startsWith('dumpsys notification')) {
      if (device.records) {
        const ids = device.records[Math.min(reads++, device.records.length - 1)] ?? []
        return `NOTIFICATION MANAGER\n${ids.map(record).join('\n')}\n`
      }
      const posted = device.posted ?? [0]
      const n = posted[Math.min(reads++, posted.length - 1)] ?? 0
      return `NOTIFICATION MANAGER\n${Array.from({ length: n }, (_, i) => record(i + 1)).join('\n')}\n`
    }
    if (shell.startsWith('pidof')) {
      const pids = device.pids ?? ['']
      return `${pids[Math.min(pidReads++, pids.length - 1)]}\n`
    }
    return ''
  }
  const prep = new DevicePrep({
    prepare: async () => {
      prepared++
    },
    log: () => {},
    now: () => 0,
  })
  const target: TargetConfig = {
    name: 'mobile',
    kind: 'app',
    [platform]: 'dev.example',
    scheme: 'example',
    notificationLink: '/test/notify?payload={payload}',
  }
  const s = new PhoneSession(maestro, {
    platform,
    device: platform === 'ios' ? 'SIM-1' : 'EMU-1',
    appId: 'dev.example',
    target,
    profile: `${platform}-x`,
    log: () => {},
    saved: {},
    configDir: runDir,
    runDir,
    keychain: false,
    prep,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms
    },
    exec,
    shot: async () => {
      if (!device.screens) throw new Error('no screen')
      const shown = device.screens[Math.min(shots++, device.screens.length - 1)]
      return new Uint8Array(shown === 'banner' ? banner : home)
    },
  })
  return { s, events, prepared: () => prepared }
}

const step = (...actions: Action[]): ResolvedStep => ({
  on: 'mobile',
  screen: 'arrived',
  do: actions,
  flow: 'f',
  index: 3,
  at: { file: 'f.flow.yaml', line: 1, col: 1 },
})
const apns = JSON.stringify({
  aps: { alert: { title: 'Your case moved', body: 'Open it' } },
  body: { type: 'example', id: '42' },
})
const without = (e: string) => e.replace(/@\d+ /, ' ')

test('iOS, closed: terminate, then push the payload as it is, then tap the banner at once', async () => {
  const { s, events, prepared } = session('ios')
  const r = await s.step(
    step({ notify: { payload: apns, app: 'closed' } }, { tapNotification: 'Your case moved' }),
    {},
  )
  assert.equal(r.ok, true)
  const file = join(runDir, 'notifications', '1.apns')
  assert.deepEqual(events.map(without), [
    'xcrun simctl terminate SIM-1 dev.example',
    `xcrun simctl push SIM-1 dev.example ${file}`,
    'maestro [{"tapOn":{"point":"50%,10%"}}]',
  ])
  // The body the push carried is the payload, byte for byte: the app reads its data where the
  // payload puts it.
  assert.equal(readFileSync(file, 'utf8'), apns)
  // The tap waits only for the banner to drop, and the device prep runs again after it.
  const pushedAt = Number(/@(\d+)/.exec(events[1] ?? '')?.[1])
  const tappedAt = Number(/@(\d+)/.exec(events[2] ?? '')?.[1])
  assert.equal(tappedAt - pushedAt, BANNER_SETTLE_MS)
  assert.ok(BANNER_SETTLE_MS <= 700)
  assert.equal(prepared(), 1)
  // Said with any failure of the step: the banner was never seen.
  assert.match(r.caveat ?? '', /"Your case moved" may not have been shown/)
})

test('iOS, background: the home key before the push; the next payload gets its own file', async () => {
  const { s, events } = session('ios')
  const both = step(
    { notify: { payload: apns, app: 'background' } },
    { tapNotification: 'Your case moved' },
  )
  assert.equal((await s.step(both, {})).ok, true)
  assert.equal((await s.step(both, {})).ok, true)
  assert.deepEqual(events.map(without), [
    'maestro [{"pressKey":"home"}]',
    `xcrun simctl push SIM-1 dev.example ${join(runDir, 'notifications', '1.apns')}`,
    'maestro [{"tapOn":{"point":"50%,10%"}}]',
    'maestro [{"pressKey":"home"}]',
    `xcrun simctl push SIM-1 dev.example ${join(runDir, 'notifications', '2.apns')}`,
    'maestro [{"tapOn":{"point":"50%,10%"}}]',
  ])
})

test('iOS: a payload that is not a JSON object fails the step before anything reaches the device', async () => {
  const { s, events } = session('ios')
  const r = await s.step(
    step({ notify: { payload: 'Hello', app: 'closed' } }, { tapNotification: 'Hello' }),
    {},
  )
  assert.equal(r.ok, false)
  assert.match(r.error ?? '', /payload goes to `xcrun simctl push`, which takes a JSON object/)
  assert.deepEqual(events, [])
})

test('iOS: a failure after the tap says the notification may not have been shown', async () => {
  const { s } = session('ios', { failOn: 'Next' })
  const r = await s.step(
    step(
      { notify: { payload: apns, app: 'background' } },
      { tapNotification: 'Your case moved' },
      { tap: 'Next' },
    ),
    {},
  )
  assert.equal(r.ok, false)
  assert.match(r.error ?? '', /^Action 3, tap "Next": /)
  assert.match(r.caveat ?? '', /may not have been shown/)
})

test('Android, closed: link, home at once, wait for the post, am kill until the process is gone; never force-stop', async () => {
  // A payload of about 1.5 KB: the link carries it whole.
  const big = JSON.stringify({
    message: { data: { title: 'Your case moved', text: 'x'.repeat(1500) } },
  })
  const { s, events, prepared } = session('android', { posted: [1, 1, 1, 2], pids: ['4242', ''] })
  const r = await s.step(
    step({ notify: { payload: big, app: 'closed' } }, { tapNotification: 'Your case (moved)' }),
    {},
  )
  assert.equal(r.ok, true, r.error)
  const plain = events.map(without)
  const link = /"openLink":"([^"]+)"/.exec(plain[1] ?? '')?.[1] ?? ''
  assert.deepEqual(plain, [
    'adb -s EMU-1 shell dumpsys notification --noredact',
    `maestro [{"openLink":"${link}"}]`,
    'maestro [{"pressKey":"home"}]',
    'adb -s EMU-1 shell dumpsys notification --noredact',
    'adb -s EMU-1 shell dumpsys notification --noredact',
    'adb -s EMU-1 shell dumpsys notification --noredact',
    'adb -s EMU-1 shell am kill dev.example',
    'adb -s EMU-1 shell pidof dev.example || true',
    'adb -s EMU-1 shell pidof dev.example || true',
    'adb -s EMU-1 shell cmd statusbar expand-notifications',
    'maestro [{"extendedWaitUntil":{"visible":{"text":".*Your case \\\\(moved\\\\).*"},"timeout":10000}},{"tapOn":{"text":".*Your case \\\\(moved\\\\).*"}}]',
  ])
  const prefix = 'example://test/notify?payload='
  assert.ok(link.startsWith(prefix), link)
  assert.equal(Buffer.from(link.slice(prefix.length), 'base64url').toString('utf8'), big)
  assert.match(link.slice(prefix.length), /^[A-Za-z0-9_-]+$/)
  assert.ok(!events.some((e) => e.includes('force-stop')))
  assert.equal(prepared(), 1)
  assert.equal(r.caveat, undefined) // Android reads the shade: the text was seen
})

test('Android, background: no am kill', async () => {
  const { s, events } = session('android', { posted: [0, 1] })
  const r = await s.step(step({ notify: { payload: '{}', app: 'background' } }), {})
  assert.equal(r.ok, true, r.error)
  const plain = events.map(without)
  // The home key right after the link, before the wait: the notification arrives with the app in the background.
  assert.equal(plain[2], 'maestro [{"pressKey":"home"}]')
  assert.match(plain[1] ?? '', /"openLink"/)
  assert.ok(!events.some((e) => / am kill | force-stop/.test(e)))
})

test('Android: the step fails with its reason when the app posts nothing, after opening the link twice', async () => {
  const { s, events } = session('android', { posted: [2] })
  const r = await s.step(step({ notify: { payload: '{}', app: 'closed' } }), {})
  assert.equal(r.ok, false)
  assert.equal(
    r.error,
    `Action 1, notify (app closed): the app posted no notification within ${POST_WAIT_MS / 1000} s after its notification link opened a second time (\`dumpsys notification\` shows 2 of dev.example, none new).`,
  )
  assert.equal(events.filter((e) => e.includes('"openLink"')).length, 2)
  // A home key after each link, and nothing after: no kill.
  assert.equal(events.filter((e) => e.includes('"pressKey"')).length, 2)
  assert.ok(!events.some((e) => /am kill/.test(e)))
})

test('Android: a notification that replaces the one before (same count, new record) counts as posted', async () => {
  // One notification before (record 1); the post replaces it (record 7): the count stays at 1.
  const { s, events } = session('android', { records: [[1], [1], [7]] })
  const r = await s.step(step({ notify: { payload: '{}', app: 'background' } }), {})
  assert.equal(r.ok, true, r.error)
  assert.equal(events.filter((e) => e.includes('"openLink"')).length, 1)
})

test('Android: a link dropped by an app still settling is opened once more', async () => {
  // Nothing for the first REOPEN_AFTER_MS (reads every 250 ms), then the post.
  const reads = REOPEN_AFTER_MS / 250 + 3
  const { s, events } = session('android', { posted: [...Array(reads).fill(0), 1] })
  const r = await s.step(step({ notify: { payload: '{}', app: 'background' } }), {})
  assert.equal(r.ok, true, r.error)
  const opens = events.filter((e) => e.includes('"openLink"'))
  assert.equal(opens.length, 2)
  // The second link is opened once the first had REOPEN_AFTER_MS to post, not before.
  const at = Number(/@(\d+) /.exec(opens[1] ?? '')?.[1])
  assert.ok(at >= REOPEN_AFTER_MS, `second link at ${at} ms`)
  assert.equal(events.filter((e) => e.includes('"pressKey"')).length, 2)
})

test('Android: the step fails naming the process when am kill leaves it running', async () => {
  const { s } = session('android', { posted: [0, 1], pids: ['4242'] })
  const r = await s.step(step({ notify: { payload: '{}', app: 'closed' } }), {})
  assert.equal(r.ok, false)
  assert.equal(
    r.error,
    `Action 1, notify (app closed): dev.example was still running ${KILL_WAIT_MS / 1000} s after \`am kill\` (pid 4242), so the app is not closed.`,
  )
})

test('Android: a notification not in the shade fails with the hint', async () => {
  const { s } = session('android', { failOn: 'Hello' })
  const r = await s.step(step({ tapNotification: 'Hello' }), {})
  assert.equal(r.ok, false)
  assert.match(
    r.error ?? '',
    /^Action 1, tap the notification "Hello": No notification whose text contains "Hello" showed in the notification shade within 10 s\. Maestro said: /,
  )
})

test("postedCount counts the package's notification records only", () => {
  const dumpsys = [
    record(1),
    '  NotificationRecord(0x09: pkg=dev.example.other user=UserHandle{0} id=9',
    '    mAdjustments=[] pkg=dev.example',
    record(2),
  ].join('\n')
  assert.equal(postedCount(dumpsys, 'dev.example'), 2)
  assert.deepEqual([...postedRecords(dumpsys, 'dev.example')], ['0x01', '0x02'])
})

test('the replay file says where the run delivered and tapped the notification', () => {
  const ios = session('ios')
  const notified = step({ notify: { payload: apns, app: 'closed' } }, { tapNotification: 'Hi' })
  const a = ios.s.replay([[notified]])?.content ?? ''
  assert.match(
    a,
    /# f, step 3: here the run closed the app \(xcrun simctl terminate SIM-1 dev\.example\) and delivered a notification/,
  )
  assert.match(
    a,
    /# f, step 3: here the run tapped the banner of the notification "Hi" by its place.*\n- tapOn:\n {4}point: 50%,10%/,
  )
  const android = session('android')
  const b =
    android.s.replay([
      [
        {
          ...notified,
          do: [{ notify: { payload: '{}', app: 'closed' } }, { tapNotification: 'Hi' }],
        },
      ],
    ])?.content ?? ''
  assert.match(b, /am kill dev\.example; never am force-stop/)
  assert.match(b, /expand-notifications\) and tapped the notification "Hi"\.\n- extendedWaitUntil:/)
})

test('iOS: the tap waits until the banner shows on the screen, then taps its middle', async () => {
  // Two reads before the push agree (the screen stands still); after it, the banner shows on the
  // second read: the first push after a simulator boots showed its banner 5.5 s late (2026-12-10).
  const { s, events } = session('ios', { screens: ['home', 'home', 'home', 'banner'] })
  const r = await s.step(
    step({ notify: { payload: apns, app: 'background' } }, { tapNotification: 'Your case moved' }),
    {},
  )
  assert.equal(r.ok, true)
  const pushedAt = Number(/@(\d+)/.exec(events[1] ?? '')?.[1])
  const tappedAt = Number(/@(\d+)/.exec(events[2] ?? '')?.[1])
  assert.equal(events[2]?.replace(/@\d+ /, ' '), 'maestro [{"tapOn":{"point":"50%,10%"}}]')
  assert.equal(tappedAt - pushedAt, BANNER_POLL_MS + BANNER_DROP_MS)
  assert.match(r.caveat ?? '', /saw the notification's banner/)
})

test('iOS: a banner that never shows fails the step saying so, with no tap', async () => {
  const { s, events } = session('ios', { screens: ['home'] })
  const r = await s.step(
    step({ notify: { payload: apns, app: 'closed' } }, { tapNotification: 'Your case moved' }),
    {},
  )
  assert.equal(r.ok, false)
  assert.match(r.error ?? '', new RegExp(`banner did not show within ${BANNER_WAIT_MS / 1000} s of the push`))
  assert.equal(events.filter((e) => e.includes('tapOn')).length, 0)
})
