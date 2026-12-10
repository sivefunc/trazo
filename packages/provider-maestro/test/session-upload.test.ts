// `upload` through the Files picker, in a session with a fake Maestro and a fake `xcrun` and `adb`
// on the PATH: the file goes into the simulator's On My iPhone, or onto the Android device, and
// `stop` takes it out again.

import assert from 'node:assert/strict'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { TargetConfig } from '@trazo/format'
import { PhoneSession } from '../src/index.ts'
import type { Maestro } from '../src/mcp.ts'
import { DevicePrep } from '../src/prep.ts'

const dir = mkdtempSync(join(tmpdir(), 'trazo-files-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const group = join(dir, 'AppGroup')
const onMyIPhone = join(group, 'File Provider Storage')
// Answers `simctl get_app_container <udid> com.apple.DocumentsApp groups`; anything else exits 0.
writeFileSync(
  join(dir, 'xcrun'),
  `#!/bin/sh
if [ "$2" = get_app_container ] && [ "$5" = groups ]; then
  printf 'group.com.apple.Documents\\t/nowhere\\ngroup.com.apple.FileProvider.LocalStorage\\t%s\\n' "${group}"
fi
`,
)
chmodSync(join(dir, 'xcrun'), 0o755)
// Logs each call; a media library query finds the name it asks for, as when the file is there.
const adbLog = join(dir, 'adb.log')
writeFileSync(
  join(dir, 'adb'),
  `#!/bin/sh
printf '%s\\n' "$*" >> "${adbLog}"
case "$4" in
  *"content query"*)
    name=$(printf '%s' "$4" | sed -n "s/.*_display_name='\\([^']*\\)'.*/\\1/p")
    echo "Row: 0 _id=1, _display_name=$name" ;;
esac
`,
)
chmodSync(join(dir, 'adb'), 0o755)
process.env.PATH = `${dir}:${process.env.PATH}`

// Silent if wrong: files left in On My iPhone pile up in the simulator's Files picker, run after run.
test('the Files picker upload puts the file in On My iPhone, and stop removes it', async () => {
  const configDir = join(dir, 'project')
  mkdirSync(join(configDir, 'fixtures'), { recursive: true })
  writeFileSync(join(configDir, 'fixtures/proof.png'), 'png')
  const sent: string[] = []
  let shown: string[] = []
  const maestro = {
    async run(yaml: string) {
      sent.push(yaml)
      // What On My iPhone holds when the picker is open.
      if (yaml.includes('Browse')) shown = existsSync(onMyIPhone) ? readdirSync(onMyIPhone) : []
    },
    inspect: async () => '{}',
    async close() {},
  } as unknown as Maestro
  const target: TargetConfig = { name: 'mobile', kind: 'app', ios: 'dev.example' }
  const s = new PhoneSession(maestro, {
    platform: 'ios',
    device: 'SIM-1',
    appId: 'dev.example',
    target,
    profile: 'ios-x',
    log: () => {},
    saved: {},
    configDir,
    runDir: join(dir, 'run'),
    keychain: false,
    prep: new DevicePrep({ prepare: async () => {}, log: () => {}, now: () => 0 }),
  })
  const at = { file: 'x.flow.yaml', line: 1, col: 1 }
  const result = await s.step(
    {
      on: 'mobile',
      flow: 'x',
      index: 1,
      at,
      do: [{ upload: { into: { id: 'proof-add' }, file: 'fixtures/proof.png', picker: 'files' } }],
    },
    {},
  )
  assert.deepEqual(result.ok, true, JSON.stringify(result))
  // The fresh copy, by its unique name, was there when the picker was open, and only it.
  assert.equal(shown.length, 1)
  assert.match(shown[0] ?? '', /^\d+-1\.png$/)
  const cell = (shown[0] ?? '').replace(/\.png$/, ', png')
  assert.ok(sent.some((y) => y.includes(cell)))
  await s.stop()
  assert.deepEqual(readdirSync(onMyIPhone), [])
})

// Silent if wrong: a document handed to addMedia fails only on a device, and files left in
// Download and Pictures pile up in the Files picker's Recent, run after run.
test('on Android a document is pushed to Download and scanned, a photo added, and stop removes both', async () => {
  const configDir = join(dir, 'android')
  mkdirSync(join(configDir, 'fixtures'), { recursive: true })
  writeFileSync(join(configDir, 'fixtures/document.pdf'), '%PDF-1.4')
  writeFileSync(join(configDir, 'fixtures/proof.png'), 'png')
  writeFileSync(adbLog, '')
  const sent: string[] = []
  const maestro = {
    async run(yaml: string) {
      sent.push(yaml)
    },
    inspect: async () => '{}',
    async close() {},
  } as unknown as Maestro
  const target: TargetConfig = { name: 'mobile', kind: 'app', android: 'dev.example' }
  const s = new PhoneSession(maestro, {
    platform: 'android',
    device: 'EMU-1',
    appId: 'dev.example',
    target,
    profile: 'android-x',
    log: () => {},
    saved: {},
    configDir,
    runDir: join(dir, 'android-run'),
    keychain: false,
    prep: new DevicePrep({ prepare: async () => {}, log: () => {}, now: () => 0 }),
  })
  const into = { id: 'attach' }
  const result = await s.step(
    {
      on: 'mobile',
      flow: 'x',
      index: 1,
      at: { file: 'x.flow.yaml', line: 1, col: 1 },
      do: [
        { upload: { into, file: 'fixtures/document.pdf', picker: 'files' } },
        { upload: { into, file: 'fixtures/proof.png', picker: 'files' } },
      ],
    },
    {},
  )
  assert.deepEqual(result.ok, true, JSON.stringify(result))
  const calls = () =>
    readFileSync(adbLog, 'utf8')
      .split('\n')
      .filter((l) => /push|content|rm -f/.test(l))
  const during = calls()
  const pdf = /\/(\d+-1\.pdf)$/.exec(during[0] ?? '')?.[1] ?? ''
  const png = /\/(\d+-2\.png)$/m.exec(sent.join('\n'))?.[1] ?? ''
  assert.ok(pdf && png, `${during.join('\n')}\n${sent.join('\n')}`)
  // The document: pushed, scanned, found in the library's downloads; never handed to addMedia.
  assert.deepEqual(during.slice(0, 3), [
    `-s EMU-1 push ${join(dir, 'android-run/media', pdf)} /sdcard/Download/${pdf}`,
    `-s EMU-1 shell content call --uri content://media --method scan_file --arg "$(realpath '/sdcard/Download/${pdf}')"`,
    `-s EMU-1 shell content query --uri content://media/external/downloads --projection _id:_display_name --where "_display_name='${pdf}'"`,
  ])
  assert.ok(!sent.some((y) => y.includes('addMedia') && y.includes('.pdf')))
  assert.ok(sent.some((y) => y.includes(`text: ${pdf.replace('.', '\\.')}`)))
  // The photo: addMedia, then the library's images have it.
  assert.ok(sent.some((y) => y.includes('addMedia') && y.includes(png)))
  assert.ok(during.some((l) => l.includes('external/images/media') && l.includes(png)))
  // Nothing is removed while the run goes on; at stop, each file and its row, by name.
  assert.ok(!during.some((l) => /delete|rm -f/.test(l)))
  await s.stop()
  assert.deepEqual(calls().slice(during.length), [
    `-s EMU-1 shell content delete --uri content://media/external/images/media --where "_display_name='${png}'"; rm -f '/sdcard/Pictures/${png}'`,
    `-s EMU-1 shell content delete --uri content://media/external/downloads --where "_display_name='${pdf}'"; rm -f '/sdcard/Download/${pdf}'`,
  ])
})
