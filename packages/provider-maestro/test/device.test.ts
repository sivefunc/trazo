// The Android prep against a fake `adb` on the PATH: it logs each call and answers `settings get`
// from a file, so no device is needed.

import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { prepare, restore, type Saved } from '../src/device.ts'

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
