// `restart` and `link` (the app closed) in a session with a fake Maestro, a fake `exec` (for
// `xcrun` and `adb`) and a fake clock: no phone, no simulator. What a run cannot show is what
// reaches the device and in what order: a `launchApp` would give the app every permission again,
// a `clearState` would sign it out, a link sent before the process ended would reach a warm app.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Action, ResolvedStep, TargetConfig } from '@trazo/format'
import { parse } from 'yaml'
import { CLOSE_WAIT_MS, LINK_AFTER_CLOSE_MS, PhoneSession, START_WAIT_MS } from '../src/index.ts'
import type { Maestro } from '../src/mcp.ts'
import { DevicePrep } from '../src/prep.ts'

interface Device {
  /** Android: what `pidof` prints, read by read; the last one repeats. */
  pids?: string[]
  /** Android: `am start` exits with an error. */
  startFails?: boolean
  /** What each `inspect_screen` shows, read by read; the last one repeats. */
  screens?: string[][]
  scheme?: string
}

function session(platform: 'ios' | 'android', device: Device = {}) {
  const events: string[] = []
  const logs: string[] = []
  let clock = 0
  let pidReads = 0
  let shown = 0
  let prepared = 0
  const maestro = {
    async run(yaml: string) {
      events.push(`maestro ${JSON.stringify(parse(yaml.split('---\n')[1] ?? ''))}`)
    },
    async inspect() {
      const screens = device.screens ?? [['Home']]
      const texts = screens[Math.min(shown++, screens.length - 1)] ?? []
      return JSON.stringify({ ui_schema: { platform }, elements: texts.map((a11y) => ({ a11y })) })
    },
    async close() {},
  } as unknown as Maestro
  const exec = async (cmd: string, args: string[]) => {
    events.push(`${cmd} ${args.join(' ')}`)
    if ((args[3] ?? '').startsWith('cmd package resolve-activity'))
      return 'priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=false\ndev.example/.MainActivity\n'
    if (device.startFails && (args[3] ?? '').startsWith('am start')) throw new Error('Command failed: am start')
    if ((args[3] ?? '').startsWith('pidof')) {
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
    ...(device.scheme === '' ? {} : { scheme: device.scheme ?? 'example' }),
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
    prep,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms
    },
    exec,
  })
  return { s, events, logs, prepared: () => prepared, clock: () => clock }
}

const step = (...actions: Action[]): ResolvedStep => ({
  on: 'mobile',
  screen: 'home',
  do: actions,
  flow: 'f',
  index: 2,
  at: { file: 'f.flow.yaml', line: 1, col: 1 },
})
const pidReads = (events: string[]) => events.filter((e) => e.includes('pidof')).length

test('iOS restart: terminate, then launch, data kept, permissions untouched; the prep runs again', async () => {
  const { s, events, prepared } = session('ios')
  const r = await s.step(step({ restart: true }), {})
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(events, [
    'xcrun simctl terminate SIM-1 dev.example',
    'xcrun simctl launch SIM-1 dev.example',
  ])
  assert.equal(prepared(), 1)
})

test('iOS link with the app closed: terminate, then the link; «Open in …?» answered when it shows', async () => {
  const quiet = session('ios')
  const r = await quiet.s.step(step({ link: { path: '/requests/7', app: 'closed' } }), {})
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(quiet.events, [
    'xcrun simctl terminate SIM-1 dev.example',
    'maestro [{"openLink":"example://requests/7"}]',
  ])
  const asked = session('ios', { screens: [['Open in “Example”?', 'Cancel', 'Open'], ['Home']] })
  assert.equal(
    (await asked.s.step(step({ link: { path: '/requests/7', app: 'closed' } }), {})).ok,
    true,
  )
  assert.deepEqual(asked.events.slice(1), [
    'maestro [{"openLink":"example://requests/7"}]',
    'maestro [{"tapOn":"Open|Abrir"}]',
  ])
})

test('Android restart: home, am kill until the process is gone, the launcher, wait for its process; never force-stop', async () => {
  const { s, events, logs, prepared } = session('android', { pids: ['4242', '', '', '5151'] })
  const r = await s.step(step({ restart: true }), {})
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(events, [
    'maestro [{"pressKey":"home"}]',
    'adb -s EMU-1 shell am kill dev.example',
    'adb -s EMU-1 shell pidof dev.example || true',
    'adb -s EMU-1 shell am kill dev.example',
    'adb -s EMU-1 shell pidof dev.example || true',
    'adb -s EMU-1 shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER dev.example',
    'adb -s EMU-1 shell am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n dev.example/.MainActivity',
    'adb -s EMU-1 shell pidof dev.example || true',
    'adb -s EMU-1 shell pidof dev.example || true',
  ])
  assert.deepEqual(logs, [])
  assert.equal(prepared(), 1)
})

test('Android link with the app closed: the process ends, a pause, then the link opens it', async () => {
  const { s, events, clock } = session('android')
  const r = await s.step(step({ link: { path: 'requests/7', app: 'closed' } }), {})
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(events, [
    'maestro [{"pressKey":"home"}]',
    'adb -s EMU-1 shell am kill dev.example',
    'adb -s EMU-1 shell pidof dev.example || true',
    'maestro [{"openLink":"example://requests/7"}]',
  ])
  // Opened 73 ms after the kill, the link never reached the app (2026-12-12): the run waits as a person would.
  assert.ok(clock() >= LINK_AFTER_CLOSE_MS, `opened after ${clock()} ms`)
})

test('Android: a process am kill cannot end is force-stopped after CLOSE_WAIT_MS, said in the log', async () => {
  // Running through every `am kill` (one at 0 ms, then every 250 ms up to 5 s), gone after the
  // force-stop, then started.
  const kills = CLOSE_WAIT_MS / 250 + 1
  const { s, events, logs } = session('android', {
    pids: [...Array(kills).fill('4242'), '', '5151'],
  })
  const r = await s.step(step({ restart: true }), {})
  assert.equal(r.ok, true, r.error)
  assert.ok(events.includes('adb -s EMU-1 shell am force-stop dev.example'))
  assert.equal(events.filter((e) => e.endsWith('am kill dev.example')).length, kills)
  assert.match(
    logs[0] ?? '',
    /still running 5 s after `am kill` \(pid 4242\); ended with `am force-stop`/,
  )
  // A process that outlives both fails the step before any launch.
  const stuck = session('android', { pids: ['4242'] })
  const r2 = await stuck.s.step(step({ restart: true }), {})
  assert.equal(
    r2.error,
    'Action 1, restart: dev.example was still running after `am kill` and `am force-stop` (pid 4242), so the app is not closed.',
  )
  assert.ok(!stuck.events.some((e) => e.includes('am start')))
})

test('Android: an app with no process after its launch fails the step saying so', async () => {
  const { s, events, clock } = session('android', { pids: [''] })
  const r = await s.step(step({ restart: true }), {})
  assert.equal(r.ok, false)
  assert.equal(
    r.error,
    `Action 1, restart: dev.example had no process ${START_WAIT_MS / 1000} s after \`am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n dev.example/.MainActivity\`.`,
  )
  assert.ok(pidReads(events) > 2)
  assert.equal(clock(), START_WAIT_MS)
})

test('drop on a phone, and link without a scheme, fail before anything reaches the device', async () => {
  const phone = session('android')
  const dropped = await phone.s.step(step({ drop: { on: { id: 'chat' }, file: 'a.pdf' } }), {})
  assert.equal(
    dropped.error,
    "Action 1: `drop` drags a file from the computer's disk onto a page, and a phone has no such disk; run the step on the web (`only: [web]`).",
  )
  const bare = session('ios', { scheme: '' })
  const linked = await bare.s.step(step({ link: { path: '/a', app: 'closed' } }), {})
  assert.equal(linked.error, 'Action 1: `link` needs the app target to have a `scheme`.')
  assert.deepEqual([...phone.events, ...bare.events], [])
})

test('the replay file says how the run closed and started the app', () => {
  const ios =
    session('ios').s.replay([
      [step({ restart: true }), step({ link: { path: '/requests/7', app: 'closed' } })],
    ])?.content ?? ''
  assert.match(
    ios,
    /# f, step 2: here the run closed the app \(xcrun simctl terminate SIM-1 dev\.example\), its data kept, then started it \(xcrun simctl launch SIM-1 dev\.example\)\. launchApp below gives the app every permission/,
  )
  assert.match(ios, /\n- stopApp\n- launchApp\n/)
  assert.match(
    ios,
    /then opened example:\/\/requests\/7\.\n- stopApp\n- openLink: example:\/\/requests\/7\n- runFlow:/,
  )
  const android = session('android').s.replay([[step({ restart: true })]])?.content ?? ''
  assert.match(
    android,
    /am kill dev\.example; am force-stop only when that failed\), its data kept, then started it \(adb -s EMU-1 shell am start -W/,
  )
})

test('Android restart: am start exiting with an error is not a failure when the app runs; no process is', async () => {
  const started = session('android', { pids: ['4242', '', '5151'], startFails: true })
  const ok = await started.s.step(step({ restart: true }), {})
  assert.equal(ok.ok, true, ok.error)
  const never = session('android', { pids: ['4242', ''], startFails: true })
  const r = await never.s.step(step({ restart: true }), {})
  assert.equal(r.ok, false)
  assert.match(r.error ?? '', /had no process 5 s after `am start -W .*\(it said: Command failed: am start\)/)
})
