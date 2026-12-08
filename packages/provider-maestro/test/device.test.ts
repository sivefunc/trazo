// The Android prep against a fake `adb` on the PATH: it logs each call and answers `settings get`
// from a file, so no device is needed.

import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { driversFor, prepare, restore, type Saved, stopDriver } from '../src/device.ts'

const dir = mkdtempSync(join(tmpdir(), 'trazo-adb-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const calls = join(dir, 'calls')
writeFileSync(
  join(dir, 'adb'),
  `#!/bin/sh
echo "$*" >> "${calls}"
if [ "$4" = settings ] && [ "$5" = get ]; then
  case "$7" in
    sysui_demo_allowed) echo 0 ;;
    *) echo null ;;
  esac
fi
if [ "$4" = pidof ] && [ -f "${dir}/driver-up" ]; then echo 8676; fi
`,
)
chmodSync(join(dir, 'adb'), 0o755)
process.env.PATH = `${dir}:${process.env.PATH}`

test('Android prep hides error dialogs, and restore puts every setting back (S8, N6)', async () => {
  writeFileSync(calls, '')
  const saved: Saved = {}
  await prepare('android', 'emulator-5554', saved)
  assert.deepEqual(saved, { sysui_demo_allowed: '0', hide_error_dialogs: null })
  const prepared = readFileSync(calls, 'utf8').trim().split('\n')
  assert.ok(prepared.includes('-s emulator-5554 shell settings put global hide_error_dialogs 1'))
  assert.ok(prepared.includes('-s emulator-5554 shell settings put global sysui_demo_allowed 1'))

  writeFileSync(calls, '')
  await restore('android', 'emulator-5554', saved)
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n'), [
    '-s emulator-5554 shell am broadcast -a com.android.systemui.demo -e command exit',
    '-s emulator-5554 shell settings put global sysui_demo_allowed 0',
    '-s emulator-5554 shell settings delete global hide_error_dialogs',
  ])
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
