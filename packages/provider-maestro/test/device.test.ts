// The Android prep against a fake `adb` on the PATH: it logs each call and answers `settings get`
// and `cmd locale get-app-locales`, so no device is needed.

import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import {
  appLocalesOf,
  checkDevice,
  contentSizeFor,
  driversFor,
  isEmulator,
  leftFile,
  localStorageOf,
  prepare,
  putBackLeft,
  restore,
  type Saved,
  setFontScale,
  stopDriver,
} from '../src/device.ts'
import { PhoneSession } from '../src/index.ts'
import type { Maestro } from '../src/mcp.ts'
import { DevicePrep } from '../src/prep.ts'

const dir = mkdtempSync(join(tmpdir(), 'trazo-adb-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const calls = join(dir, 'calls')
writeFileSync(
  join(dir, 'adb'),
  `#!/bin/sh
echo "$*" >> "${calls}"
# Whether the file that keeps the values from before is there when a setting changes.
if [ "$5" = put ] && [ -n "$TRAZO_LEFT" ]; then
  if [ -f "$TRAZO_LEFT" ]; then echo "left: there" >> "${calls}"; else echo "left: missing" >> "${calls}"; fi
fi
if [ "$5" = put ] && [ -f "${dir}/put-fails" ]; then echo "adb: device offline" >&2; exit 1; fi
if [ "$5" = statusbar ] && [ -f "${dir}/no-statusbar" ]; then echo "Unknown command: $6" >&2; exit 255; fi
# After a first prep, the device reads as prepared.
if [ -f "${dir}/prepared" ] && [ "$4" = settings ] && [ "$5" = get ]; then echo 1; exit 0; fi
if [ -f "${dir}/prepared" ] && [ "$6" = get-app-locales ] && [ "$7" != com.android.providers.media.module ]; then echo "Locales for $7 for user 0 are [en-US]"; exit 0; fi
if [ "$4" = settings ] && [ "$5" = get ]; then
  case "$7" in
    sysui_demo_allowed) echo 0 ;;
    window_animation_scale) echo 0.5 ;;
    font_scale) echo 1.15 ;;
    transition_animation_scale) echo 1.0 ;;
    *) echo null ;;
  esac
fi
if [ "$4" = pidof ] && [ -f "${dir}/driver-up" ]; then echo 8676; fi
if [ "$3" = get-state ]; then echo device; fi
if [ "$4" = getprop ] && [ "$5" = ro.product.model ]; then echo "Pixel 7"; fi
case "$4" in "getprop ro.boot.qemu"*) cat "${dir}/qemu" ;; esac
if [ "$4" = cmd ] && [ "$6" = get-app-locales ]; then
  case "$7" in
    com.google.android.photopicker) echo "Locales for $7 for user 0 are []" ;;
    com.google.android.providers.media.module) echo "Locales for $7 for user 0 are [es-ES,en-US]" ;;
    *) echo "Unknown package $7 for userId 0" ;;
  esac
fi
`,
)
chmodSync(join(dir, 'adb'), 0o755)
process.env.PATH = `${dir}:${process.env.PATH}`

test('Android prep hides error dialogs, and restore puts every setting back (S8, N6)', async () => {
  writeFileSync(calls, '')
  const saved: Saved = {}
  await prepare('android', 'emulator-5554', saved)
  assert.deepEqual(saved, {
    sysui_demo_allowed: '0',
    hide_error_dialogs: null,
    pickerLocales: {
      'com.google.android.photopicker': '',
      'com.google.android.providers.media.module': 'es-ES,en-US',
    },
  })
  const prepared = readFileSync(calls, 'utf8').trim().split('\n')
  assert.ok(prepared.includes('-s emulator-5554 shell settings put global hide_error_dialogs 1'))
  assert.ok(prepared.includes('-s emulator-5554 shell settings put global sysui_demo_allowed 1'))
  // The photo picker alone goes to English, so `upload` finds its labels in any device language;
  // an app that is not installed is left alone.
  const english = prepared.filter((c) => c.includes('set-app-locales'))
  assert.deepEqual(english, [
    '-s emulator-5554 shell cmd locale set-app-locales com.google.android.photopicker --locales en-US',
    '-s emulator-5554 shell cmd locale set-app-locales com.google.android.providers.media.module --locales en-US',
  ])

  writeFileSync(calls, '')
  await restore('android', 'emulator-5554', saved)
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n'), [
    '-s emulator-5554 shell am broadcast -a com.android.systemui.demo -e command exit',
    '-s emulator-5554 shell cmd statusbar send-disable-flag none',
    '-s emulator-5554 shell settings put global sysui_demo_allowed 0',
    '-s emulator-5554 shell settings delete global hide_error_dialogs',
    '-s emulator-5554 shell cmd locale set-app-locales com.google.android.photopicker',
    '-s emulator-5554 shell cmd locale set-app-locales com.google.android.providers.media.module --locales es-ES,en-US',
  ])
})

// Silent if wrong: the status bar changes between two captures of the same screen, and each one is
// kept as another screenshot. Seen on API 36: `mobile show` draws a signal that keeps changing.
test('Android prep leaves nothing in the status bar that changes by itself', async () => {
  writeFileSync(calls, '')
  await prepare('android', 'emulator-5554', {})
  const bar = readFileSync(calls, 'utf8')
    .trim()
    .split('\n')
    .filter((c) => c.includes('systemui.demo') || c.includes('statusbar'))
    .map((c) => c.replace(/^.*(-e command|shell cmd) /, ''))
  assert.deepEqual(bar, [
    'enter',
    'clock -e hhmm 0941',
    'battery -e level 100 -e plugged false',
    'network -e wifi show -e level 4 -e fully true',
    'network -e mobile hide',
    'notifications -e visible false',
    'statusbar send-disable-flag notification-icons',
  ])
})

// Silent if wrong: the file of earlier values stays after every run, and each next session puts old
// values over the device's own.
test('an Android without the status bar command is prepared and put back all the same', async () => {
  const file = leftFile(dir, 'android', 'old-android')
  const saved: Saved = {}
  writeFileSync(join(dir, 'no-statusbar'), '')
  try {
    await prepare('android', 'emulator-5554', saved, false, file)
    assert.equal(existsSync(file), true)
    await restore('android', 'emulator-5554', saved, file)
  } finally {
    rmSync(join(dir, 'no-statusbar'))
  }
  assert.equal(existsSync(file), false)
})

// Silent if wrong: a second prep (after a relaunch) saves its own values, and the device is
// left in demo mode with an English picker after the run.
test('a second prep keeps the settings from before the first, so restore still puts them back', async () => {
  const saved: Saved = {}
  await prepare('android', 'emulator-5554', saved)
  const first = structuredClone(saved)
  writeFileSync(join(dir, 'prepared'), '')
  try {
    await prepare('android', 'emulator-5554', saved)
  } finally {
    rmSync(join(dir, 'prepared'))
  }
  assert.deepEqual(saved, first)
})

test("reads an app's own languages, and nothing when the device has none", () => {
  assert.equal(appLocalesOf('Locales for p for user 0 are [es-ES, en-US]\n'), 'es-ES,en-US')
  assert.equal(appLocalesOf('Locales for p for user 0 are []'), '')
  assert.equal(appLocalesOf('Unknown package p for userId 0'), undefined)
  assert.equal(appLocalesOf("cmd: Can't find service: locale"), undefined)
})

test('finds the Maestro iOS drivers left for one simulator, and only those', () => {
  const udid = '3F1C9A52-7B4E-4D60-8A2B-6C8E5F7A9D10'
  const ps = [
    `42046 /Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild test-without-building -xctestrun /tmp/${udid}1/maestro-driver-ios-config.xctestrun -destination id=${udid} -derivedDataPath /tmp/x`,
    '42047 /Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild test-without-building -xctestrun /tmp/OTHER/maestro-driver-ios-config.xctestrun -destination id=OTHER-UDID',
    `42048 /Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild build -destination id=${udid}`,
    `42059 /Users/me/Library/Developer/CoreSimulator/Devices/${udid}/data/maestro-driver-iosUITests-Runner.app/maestro-driver-iosUITests-Runner`,
    `  901 grep xcodebuild maestro-driver-ios id=${udid}`,
    '',
  ].join('\n')
  assert.deepEqual(driversFor(ps, udid), [42046])
})

test('on Android, a driver left on the device is force-stopped, and nothing is done when none is', async () => {
  writeFileSync(calls, '')
  assert.deepEqual(await stopDriver('android', 'emulator-5554'), [])
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n'), [
    '-s emulator-5554 shell pidof dev.mobile.maestro dev.mobile.maestro.test',
  ])

  writeFileSync(join(dir, 'driver-up'), '')
  writeFileSync(calls, '')
  assert.deepEqual(await stopDriver('android', 'emulator-5554'), [8676])
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n'), [
    '-s emulator-5554 shell pidof dev.mobile.maestro dev.mobile.maestro.test',
    '-s emulator-5554 shell am force-stop dev.mobile.maestro',
    '-s emulator-5554 shell am force-stop dev.mobile.maestro.test',
  ])
})

test('an emulator answers 1 on one of the two qemu lines, or has an emulator serial', () => {
  for (const qemu of ['1\n\n', '\n1\n']) {
    assert.equal(isEmulator('R58N1234ABC', qemu), true, JSON.stringify(qemu))
    assert.equal(isEmulator('emulator-5554', qemu), true, JSON.stringify(qemu))
  }
  assert.equal(isEmulator('R58N1234ABC', '\n\n'), false)
  assert.equal(isEmulator('emulator-5554', '\n\n'), true)
  // A property that merely contains 1 is not the flag.
  assert.equal(isEmulator('R58N1234ABC', '10\n\n'), false)
})

test('`physical: refuse` refuses a phone on adb, and `allow` (the default) never asks', async () => {
  writeFileSync(join(dir, 'qemu'), '\n\n')
  writeFileSync(calls, '')
  await assert.rejects(
    checkDevice('android', 'R58N1234ABC', 'refuse'),
    /R58N1234ABC is a physical device, and the config says `devices: \{ physical: refuse \}`\./,
  )
  assert.equal(await checkDevice('android', 'emulator-5554', 'refuse'), 'android-pixel-7')
  writeFileSync(join(dir, 'qemu'), '1\n\n')
  assert.equal(await checkDevice('android', 'R58N1234ABC', 'refuse'), 'android-pixel-7')
  assert.equal((readFileSync(calls, 'utf8').match(/qemu/g) ?? []).length, 6) // 3 checks, 2 props each

  writeFileSync(join(dir, 'qemu'), '\n\n')
  writeFileSync(calls, '')
  assert.equal(await checkDevice('android', 'R58N1234ABC'), 'android-pixel-7')
  assert.equal(await checkDevice('android', 'R58N1234ABC', 'allow'), 'android-pixel-7')
  assert.ok(!readFileSync(calls, 'utf8').includes('qemu'), '`allow` reads no qemu property')
})

test("finds the Files app's local storage in simctl's list of its groups", () => {
  const groups = [
    'group.com.apple.FileProvider.LocalStorage\t/sims/A/data/Containers/Shared/AppGroup/1111',
    'group.com.apple.FileProvider.LocalStorageExtra\t/sims/A/data/Containers/Shared/AppGroup/2222',
    'group.com.apple.Documents\t/sims/A/data/Containers/Shared/AppGroup/3333',
    '',
  ].join('\n')
  assert.equal(localStorageOf(groups), '/sims/A/data/Containers/Shared/AppGroup/1111')
  assert.equal(localStorageOf('group.com.apple.Documents\t/x\n'), undefined)
})

// Silent if wrong: with the simulator shown in a window, iOS keeps its keyboard shrunk, a field
// keeps its focus after a tap elsewhere, and the flow waits out its timeout on a check that never ran.
test('iOS prep shows the keyboard whatever keyboard is connected, and restore puts it back', async () => {
  const xcrunCalls = join(dir, 'xcrun-calls')
  writeFileSync(
    join(dir, 'xcrun'),
    `#!/bin/sh
echo "$*" >> "${xcrunCalls}"
if [ "$4" = defaults ] && [ "$5" = read ]; then
  if [ -f "${dir}/kbd-fails" ]; then echo "simctl: the device did not answer" >&2; exit 1; fi
  if [ -f "${dir}/kbd" ]; then cat "${dir}/kbd"; exit 0; fi
  echo "The domain/default pair does not exist" >&2; exit 1
fi
`,
  )
  chmodSync(join(dir, 'xcrun'), 0o755)
  const defaults = (line: string) => line.split(' ').slice(3).join(' ')
  const run = async (kbd: string | null, readFails = false) => {
    writeFileSync(xcrunCalls, '')
    if (kbd === null) rmSync(join(dir, 'kbd'), { force: true })
    else writeFileSync(join(dir, 'kbd'), `${kbd}\n`)
    if (readFails) writeFileSync(join(dir, 'kbd-fails'), '')
    else rmSync(join(dir, 'kbd-fails'), { force: true })
    const saved: Saved = {}
    await prepare('ios', 'SIM-1', saved)
    await prepare('ios', 'SIM-1', saved) // after a relaunch: the value from before the first run stays
    await restore('ios', 'SIM-1', saved)
    return {
      saved,
      calls: readFileSync(xcrunCalls, 'utf8')
        .trim()
        .split('\n')
        .filter((l) => l.includes('defaults')),
    }
  }
  const on = await run('1')
  assert.deepEqual(on.saved, { keyboardMinimization: '1' })
  assert.deepEqual(on.calls.map(defaults), [
    'defaults read com.apple.keyboard.preferences AutomaticMinimizationEnabled',
    'defaults write com.apple.keyboard.preferences AutomaticMinimizationEnabled -bool NO',
    'defaults write com.apple.keyboard.preferences AutomaticMinimizationEnabled -bool NO',
    'defaults write com.apple.keyboard.preferences AutomaticMinimizationEnabled -bool YES',
  ])
  const unset = await run(null)
  assert.deepEqual(unset.saved, { keyboardMinimization: null })
  assert.equal(
    defaults(unset.calls.at(-1) ?? ''),
    'defaults delete com.apple.keyboard.preferences AutomaticMinimizationEnabled',
  )
  // A read that fails for another reason records nothing: restore leaves the user's value alone.
  const failed = await run('1', true)
  assert.deepEqual(failed.saved, {})
  assert.ok(!failed.calls.some((l) => / delete | -bool YES/.test(l)), failed.calls.join('\n'))
})

// Silent if wrong: a device left with its animations off after the run, or a second prep
// (after a relaunch) saving its own 0s, so that restore "puts back" 0.
test('animations off: Android scales to 0 and back, iOS Reduce Motion on and back, kept across preps', async () => {
  writeFileSync(calls, '')
  const saved: Saved = {}
  await prepare('android', 'emulator-5554', saved, true)
  assert.deepEqual(
    [saved.window_animation_scale, saved.transition_animation_scale, saved.animator_duration_scale],
    ['0.5', '1.0', null],
  )
  const first = structuredClone(saved)
  writeFileSync(join(dir, 'prepared'), '')
  try {
    await prepare('android', 'emulator-5554', saved, true)
  } finally {
    rmSync(join(dir, 'prepared'))
  }
  assert.deepEqual(saved, first)
  const scales = (lines: string[]) => lines.filter((l) => /_scale/.test(l))
  assert.deepEqual(
    scales(readFileSync(calls, 'utf8').trim().split('\n')).filter((l) => / put /.test(l)),
    [
      '-s emulator-5554 shell settings put global window_animation_scale 0',
      '-s emulator-5554 shell settings put global transition_animation_scale 0',
      '-s emulator-5554 shell settings put global animator_duration_scale 0',
      '-s emulator-5554 shell settings put global window_animation_scale 0',
      '-s emulator-5554 shell settings put global transition_animation_scale 0',
      '-s emulator-5554 shell settings put global animator_duration_scale 0',
    ],
  )
  writeFileSync(calls, '')
  await restore('android', 'emulator-5554', saved)
  assert.deepEqual(scales(readFileSync(calls, 'utf8').trim().split('\n')), [
    '-s emulator-5554 shell settings put global window_animation_scale 0.5',
    '-s emulator-5554 shell settings put global transition_animation_scale 1.0',
    '-s emulator-5554 shell settings delete global animator_duration_scale',
  ])
  // Without `animations: off` the scales are not touched.
  writeFileSync(calls, '')
  await prepare('android', 'emulator-5554', {})
  assert.deepEqual(scales(readFileSync(calls, 'utf8').trim().split('\n')), [])

  const xcrunCalls = join(dir, 'xcrun-calls')
  writeFileSync(
    join(dir, 'xcrun'),
    `#!/bin/sh
echo "$*" >> "${xcrunCalls}"
if [ "$4" = defaults ] && [ "$5" = read ]; then
  if [ "$6" = com.apple.Accessibility ] && [ -f "${dir}/motion" ]; then cat "${dir}/motion"; exit 0; fi
  echo "The domain/default pair does not exist" >&2; exit 1
fi
`,
  )
  chmodSync(join(dir, 'xcrun'), 0o755)
  const motion = (lines: string[]) =>
    lines
      .filter((l) => l.includes('ReduceMotionEnabled'))
      .map((l) => l.split(' ').slice(3).join(' '))
  const run = async (was: string | null, quiet: boolean) => {
    writeFileSync(xcrunCalls, '')
    if (was === null) rmSync(join(dir, 'motion'), { force: true })
    else writeFileSync(join(dir, 'motion'), `${was}\n`)
    const saved: Saved = {}
    await prepare('ios', 'SIM-1', saved, quiet)
    await prepare('ios', 'SIM-1', saved, quiet)
    await restore('ios', 'SIM-1', saved)
    return { saved, calls: motion(readFileSync(xcrunCalls, 'utf8').trim().split('\n')) }
  }
  const off = await run('0', true)
  assert.equal(off.saved.reduceMotion, '0')
  assert.deepEqual(off.calls, [
    'defaults read com.apple.Accessibility ReduceMotionEnabled',
    'defaults write com.apple.Accessibility ReduceMotionEnabled -bool YES',
    'defaults write com.apple.Accessibility ReduceMotionEnabled -bool YES',
    'defaults write com.apple.Accessibility ReduceMotionEnabled -bool NO',
  ])
  // A key that was never set is deleted again, not written as NO.
  const unset = await run(null, true)
  assert.equal(unset.saved.reduceMotion, null)
  assert.equal(unset.calls.at(-1), 'defaults delete com.apple.Accessibility ReduceMotionEnabled')
  assert.deepEqual((await run('0', false)).calls, [])
})

// Silent if wrong: a run cut before its restore (a `stop` past its time, a second Ctrl-C, a
// `kill -9`) leaves the animations off; the next prep reads the 0s as the values from before, and
// a `full` run goes on with the animations off.
test('the values from before are kept in a file while changed, and the next session puts them back from it', async () => {
  const store = mkdtempSync(join(tmpdir(), 'trazo-store-'))
  const file = leftFile(store, 'android', 'emulator-5554')
  assert.equal(file, join(store, 'devices', 'android-emulator-5554.json'))
  assert.equal(
    leftFile(store, 'android', '192.168.1.5:5555'),
    join(store, 'devices', 'android-192.168.1.5_5555.json'),
  )
  process.env.TRAZO_LEFT = file
  try {
    // The prep writes the file before its first change, and keeps it with every value it saves.
    writeFileSync(calls, '')
    const saved: Saved = {}
    await prepare('android', 'emulator-5554', saved, true, file)
    const log = readFileSync(calls, 'utf8')
    assert.ok(log.includes('left: there'), log)
    assert.ok(!log.includes('left: missing'), log)
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), saved)
    assert.equal(saved.window_animation_scale, '0.5')

    // No file: nothing to put back, and the device is not touched.
    const other = leftFile(store, 'android', 'emulator-5556')
    writeFileSync(calls, '')
    assert.equal(await putBackLeft('android', 'emulator-5556', other, {}), undefined)
    assert.equal(readFileSync(calls, 'utf8'), '')

    // The run is cut here, with no restore. The next session, whatever its profile, puts the
    // values back from the file first, says so, and removes the file.
    writeFileSync(calls, '')
    const next: Saved = {}
    const line = await putBackLeft('android', 'emulator-5554', file, next)
    assert.equal(
      line,
      `a run that did not end left the device's settings changed; put back from ${file} before this run`,
    )
    assert.deepEqual(next, {})
    assert.equal(existsSync(file), false)
    const back = readFileSync(calls, 'utf8').trim().split('\n')
    assert.ok(
      back.includes('-s emulator-5554 shell settings put global window_animation_scale 0.5'),
    )
    assert.ok(
      back.includes('-s emulator-5554 shell settings put global transition_animation_scale 1.0'),
    )
    assert.ok(
      back.includes('-s emulator-5554 shell settings delete global animator_duration_scale'),
    )
    assert.ok(
      back.includes(
        '-s emulator-5554 shell am broadcast -a com.android.systemui.demo -e command exit',
      ),
    )

    // When they cannot be put back, the file stays and its values become this run's values from
    // before, so this prep does not read the changed ones and this run's restore puts them back.
    await prepare('android', 'emulator-5554', {}, true, file)
    writeFileSync(join(dir, 'put-fails'), '')
    const seeded: Saved = {}
    try {
      const failed = await putBackLeft('android', 'emulator-5554', file, seeded)
      assert.match(
        failed ?? '',
        /could not be put back now .*; this run puts them back at its end$/,
      )
    } finally {
      rmSync(join(dir, 'put-fails'))
    }
    assert.equal(existsSync(file), true)
    assert.equal(seeded.window_animation_scale, '0.5')
    // A clean restore removes the file; a failed one would have kept it.
    await restore('android', 'emulator-5554', seeded, file)
    assert.equal(existsSync(file), false)

    // A file that cannot be read is removed, and said.
    writeFileSync(file, '{ half')
    assert.match(
      (await putBackLeft('android', 'emulator-5554', file, {})) ?? '',
      /could not be read; removed/,
    )
    assert.equal(existsSync(file), false)
  } finally {
    delete process.env.TRAZO_LEFT
    rmSync(store, { recursive: true, force: true })
  }
})

// Silent if wrong: a `stop` cut while it waits for Maestro or its driver never reaches the restore.
test('stop puts the device back before it closes Maestro and stops the driver, and removes the file', async () => {
  const store = mkdtempSync(join(tmpdir(), 'trazo-store-'))
  const file = leftFile(store, 'android', 'emulator-5554')
  try {
    const saved: Saved = {}
    await prepare('android', 'emulator-5554', saved, true, file)
    writeFileSync(calls, '')
    const maestro = {
      async close() {
        writeFileSync(calls, `${readFileSync(calls, 'utf8')}maestro close\n`)
      },
    } as unknown as Maestro
    const session = new PhoneSession(maestro, {
      platform: 'android',
      device: 'emulator-5554',
      appId: 'dev.example',
      target: { name: 'mobile', kind: 'app', android: 'dev.example' },
      profile: 'android-x',
      log: () => {},
      saved,
      left: file,
      configDir: store,
      runDir: store,
      keychain: false,
      prep: new DevicePrep({ prepare: async () => {}, log: () => {} }),
    })
    await session.stop()
    const order = readFileSync(calls, 'utf8').trim().split('\n')
    const at = (pattern: RegExp) => order.findIndex((l) => pattern.test(l))
    assert.ok(at(/window_animation_scale 0\.5/) >= 0, order.join('\n'))
    assert.ok(at(/window_animation_scale 0\.5/) < at(/^maestro close$/), order.join('\n'))
    assert.ok(at(/^maestro close$/) < at(/ pidof /), order.join('\n'))
    assert.equal(existsSync(file), false)
  } finally {
    rmSync(store, { recursive: true, force: true })
  }
})

test("a fontScale goes to iOS's nearest content size, the larger on a tie", () => {
  const at = (n: number) => contentSizeFor(n).category
  assert.equal(at(0.8), 'extra-small')
  assert.equal(at(1), 'large')
  assert.equal(at(1.3), 'extra-extra-extra-large') // 23 pt
  assert.equal(at(1.5), 'accessibility-medium') // 23 and 28 pt are as near: the larger
  assert.equal(at(2), 'accessibility-large') // 33 pt
  assert.equal(at(3.2), 'accessibility-extra-extra-extra-large') // 53 pt
})

// Silent if wrong: the device left in large text after the run, or a flow without `fontScale` run in
// the large text of the flow before, its captures compared as the default size.
test('fontScale: set before the app starts, its own profile, back for the next flow, and put back by stop and by the next session', async () => {
  const store = mkdtempSync(join(tmpdir(), 'trazo-store-'))
  const file = leftFile(store, 'android', 'emulator-5554')
  try {
    writeFileSync(calls, '')
    const log: string[] = []
    const saved: Saved = {}
    const maestro = {
      async run() {
        writeFileSync(calls, `${readFileSync(calls, 'utf8')}maestro run\n`)
      },
      async close() {},
    } as unknown as Maestro
    const session = new PhoneSession(maestro, {
      platform: 'android',
      device: 'emulator-5554',
      appId: 'dev.example',
      target: { name: 'mobile', kind: 'app', android: 'dev.example' },
      profile: 'android-x',
      log: (l) => log.push(l),
      saved,
      left: file,
      configDir: store,
      runDir: store,
      keychain: false,
      prep: new DevicePrep({ prepare: async () => {}, log: () => {} }),
    })
    const font = () =>
      readFileSync(calls, 'utf8')
        .trim()
        .split('\n')
        .filter((l) => /font_scale|maestro/.test(l))
    await session.relaunch({ fontScale: 1.5 })
    assert.equal(session.profile, 'android-x-text150')
    assert.deepEqual(font(), [
      '-s emulator-5554 shell settings get system font_scale',
      '-s emulator-5554 shell settings put system font_scale 1.5',
      'maestro run',
    ])
    assert.equal(saved.fontScale, '1.15')
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).fontScale, '1.15')
    // The same size again: nothing to set.
    writeFileSync(calls, '')
    await session.relaunch({ fontScale: 1.5 })
    assert.deepEqual(font(), ['maestro run'])
    // A flow without one: the device's own size back, before the app starts.
    writeFileSync(calls, '')
    await session.relaunch()
    assert.equal(session.profile, 'android-x')
    assert.deepEqual(font(), [
      '-s emulator-5554 shell settings put system font_scale 1.15',
      'maestro run',
    ])
    assert.deepEqual(log, [
      'fontScale 1.5: Android font_scale 1.5',
      "text size back to the device's own: Android font_scale 1.15",
    ])
    // `stop` puts it back, and the file goes.
    writeFileSync(calls, '')
    await session.stop()
    assert.ok(
      font().includes('-s emulator-5554 shell settings put system font_scale 1.15'),
      font().join('\n'),
    )
    assert.equal(existsSync(file), false)

    // A device that had no size of its own gets the key deleted again, also from the file a cut run left.
    const none: Saved = { fontScale: null }
    writeFileSync(file, JSON.stringify(none))
    writeFileSync(calls, '')
    await putBackLeft('android', 'emulator-5554', file, {})
    assert.ok(
      font().includes('-s emulator-5554 shell settings delete system font_scale'),
      font().join('\n'),
    )
  } finally {
    rmSync(store, { recursive: true, force: true })
  }

  // iOS: `simctl ui` reads the category and sets the nearest one; a simulator with none fails.
  const xcrunCalls = join(dir, 'xcrun-calls')
  writeFileSync(
    join(dir, 'xcrun'),
    `#!/bin/sh
echo "$*" >> "${xcrunCalls}"
if [ "$2" = ui ] && [ "$4" = content_size ] && [ -z "$5" ]; then cat "${dir}/size"; fi
`,
  )
  chmodSync(join(dir, 'xcrun'), 0o755)
  const ios = async (was: string, scale: number) => {
    writeFileSync(xcrunCalls, '')
    writeFileSync(join(dir, 'size'), `${was}\n`)
    const s: Saved = {}
    const line = await setFontScale('ios', 'SIM-1', s, scale)
    await setFontScale('ios', 'SIM-1', s, undefined)
    await restore('ios', 'SIM-1', s)
    const sizes = readFileSync(xcrunCalls, 'utf8')
      .trim()
      .split('\n')
      .filter((l) => l.includes('content_size'))
    return { line, saved: s, sizes }
  }
  const xl = await ios('extra-large', 2)
  assert.equal(xl.line, 'fontScale 2: iOS content size accessibility-large (Body 33 pt, ×1.94)')
  assert.deepEqual(xl.saved, { contentSize: 'extra-large' })
  assert.deepEqual(xl.sizes, [
    'simctl ui SIM-1 content_size',
    'simctl ui SIM-1 content_size accessibility-large',
    'simctl ui SIM-1 content_size extra-large',
    'simctl ui SIM-1 content_size extra-large',
  ])
  // What it had cannot be read: iOS's default goes back.
  assert.equal((await ios('unknown', 1.3)).saved.contentSize, 'large')
  await assert.rejects(ios('unsupported', 1.3), /has no text size setting/)
})
