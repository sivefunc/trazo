// Files a run that did not end left on a device: listed in `devices/<platform>-<device>.files.json`
// (`PhoneSession.keepFiles`) and removed by the next session's start (`removeLeftFiles`).

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { filesFile } from '../src/device.ts'
import { removeLeftFiles } from '../src/index.ts'

const dir = mkdtempSync(join(tmpdir(), 'trazo-left-files-'))
after(() => rmSync(dir, { recursive: true, force: true }))

test('the file sits next to the settings file, by platform and device', () => {
  assert.equal(
    filesFile('/s', 'android', 'emulator-5560'),
    '/s/devices/android-emulator-5560.files.json',
  )
})

test('no file: nothing to do, no line', async () => {
  const calls: string[] = []
  const line = await removeLeftFiles(
    'android',
    'emulator-5560',
    join(dir, 'none.json'),
    async (_, c) => {
      calls.push(c)
      return ''
    },
  )
  assert.equal(line, undefined)
  assert.deepEqual(calls, [])
})

test('Android: each listed file goes with its media row, then the list goes', async () => {
  const file = join(dir, 'android.json')
  writeFileSync(
    file,
    JSON.stringify({
      android: [
        { folder: 'Pictures', name: 'foto-50mp.jpg' },
        { folder: 'Download', name: 'constancia.docx' },
      ],
      ios: [],
    }),
  )
  const calls: string[] = []
  const line = await removeLeftFiles('android', 'emulator-5560', file, async (device, c) => {
    calls.push(`${device}: ${c}`)
    return ''
  })
  assert.equal(calls.length, 2)
  assert.match(
    calls[0] as string,
    /^emulator-5560: content delete .*Pictures\/foto-50mp\.jpg.*rm -f '\/sdcard\/Pictures\/foto-50mp\.jpg'$/,
  )
  assert.match(calls[1] as string, /Download\/constancia\.docx/)
  assert.match(line as string, /removed Pictures\/foto-50mp\.jpg, Download\/constancia\.docx/)
  assert.equal(existsSync(file), false)
})

test('a file that could not go keeps the list for the next session', async () => {
  const file = join(dir, 'fails.json')
  writeFileSync(file, JSON.stringify({ android: [{ folder: 'Pictures', name: 'foto-64mp.jpg' }] }))
  const line = await removeLeftFiles('android', 'emulator-5560', file, async () => {
    throw new Error('adb: device offline')
  })
  assert.match(line as string, /could not remove Pictures\/foto-64mp\.jpg/)
  assert.equal(existsSync(file), true)
})

test('a name Trazo never puts on a device is never removed', async () => {
  const file = join(dir, 'unsafe.json')
  writeFileSync(
    file,
    JSON.stringify({ android: [{ folder: 'Pictures', name: "x'; rm -rf /sdcard; '" }] }),
  )
  const calls: string[] = []
  await removeLeftFiles('android', 'emulator-5560', file, async (_, c) => {
    calls.push(c)
    return ''
  })
  assert.deepEqual(calls, [])
})

test('iOS: the copies left in On My iPhone go', async () => {
  const copy = join(dir, 'comprobante.pdf')
  writeFileSync(copy, 'x')
  const file = join(dir, 'ios.json')
  writeFileSync(file, JSON.stringify({ android: [], ios: [copy] }))
  const line = await removeLeftFiles('ios', 'UDID', file)
  assert.equal(existsSync(copy), false)
  assert.equal(existsSync(file), false)
  assert.match(line as string, /removed comprobante\.pdf/)
})
