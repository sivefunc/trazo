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
// Logs each call. Asked whether a name is taken (`takenCommand`), it answers from `taken`, one
// name a line; any other media library query finds the name it asks for, as when the file is there.
const adbLog = join(dir, 'adb.log')
const taken = join(dir, 'taken')
writeFileSync(taken, '')
writeFileSync(
  join(dir, 'adb'),
  `#!/bin/sh
printf '%s\\n' "$*" >> "${adbLog}"
case "$4" in
  *"external/file"*)
    name=$(printf '%s' "$4" | sed -n "s/.*LIKE '\\([^']*\\)'.*/\\1/p")
    if grep -qixF "$name" "${taken}"; then echo "Row: 0 _id=9"; else echo "No result found."; fi ;;
  *"content query"*)
    name=$(printf '%s' "$4" | sed -n "s/.*_display_name='\\([^']*\\)'.*/\\1/p")
    echo "Row: 0 _id=1, _display_name=$name" ;;
esac
`,
)
chmodSync(join(dir, 'adb'), 0o755)
process.env.PATH = `${dir}:${process.env.PATH}`

const session = (platform: 'ios' | 'android', configDir: string, runDir: string, log: string[]) => {
  const sent: string[] = []
  const shown: string[][] = []
  const maestro = {
    async run(yaml: string) {
      sent.push(yaml)
      // What On My iPhone holds when the picker is open.
      if (yaml.includes('Browse')) shown.push(existsSync(onMyIPhone) ? readdirSync(onMyIPhone) : [])
    },
    inspect: async () => '{}',
    async close() {},
  } as unknown as Maestro
  const target: TargetConfig = { name: 'mobile', kind: 'app', [platform]: 'dev.example' }
  const s = new PhoneSession(maestro, {
    platform,
    device: platform === 'ios' ? 'SIM-1' : 'EMU-1',
    appId: 'dev.example',
    target,
    profile: `${platform}-x`,
    log: (line) => log.push(line),
    saved: {},
    configDir,
    runDir,
    keychain: false,
    prep: new DevicePrep({ prepare: async () => {}, log: () => {}, now: () => 0 }),
  })
  return { s, sent, shown }
}

const files = (...names: string[]) => ({
  on: 'mobile',
  flow: 'x',
  index: 1,
  at: { file: 'x.flow.yaml', line: 1, col: 1 },
  do: names.map((n) => ({
    upload: { into: { id: 'attach' }, file: `fixtures/${n}`, picker: 'files' as const },
  })),
})

// Silent if wrong: files left in On My iPhone pile up in the simulator's Files picker, run after
// run; one put over the simulator's own file, or removed at stop, loses it; a numbered name shows in
// the app and changes every run.
test('the Files picker upload puts the file in On My iPhone by its own name when free, and stop removes only it', async () => {
  const configDir = join(dir, 'project')
  mkdirSync(join(configDir, 'fixtures'), { recursive: true })
  writeFileSync(join(configDir, 'fixtures/proof.png'), 'png')
  mkdirSync(join(configDir, 'fixtures/other'), { recursive: true })
  writeFileSync(join(configDir, 'fixtures/other/proof.png'), 'another png')
  writeFileSync(join(configDir, 'fixtures/taken.pdf'), '%PDF-1.4 ours')
  // The simulator's own file, by the same name in other letter case.
  mkdirSync(onMyIPhone, { recursive: true })
  writeFileSync(join(onMyIPhone, 'TAKEN.pdf'), 'theirs')
  const log: string[] = []
  const { s, sent, shown } = session('ios', configDir, join(dir, 'run'), log)
  const result = await s.step(files('proof.png', 'proof.png', 'other/proof.png', 'taken.pdf'), {})
  assert.deepEqual(result.ok, true, JSON.stringify(result))
  // When each picker was open: the file by its own name; the same file again, the session's copy
  // by the same name (two flows of a run send the same document, and the app shows its name);
  // another file by that name, and the name the simulator has, numbered.
  assert.equal(shown.length, 4)
  assert.deepEqual(shown[0], ['TAKEN.pdf', 'proof.png'])
  assert.deepEqual(shown[1], ['TAKEN.pdf', 'proof.png'])
  const other = (shown[2] ?? []).find((f) => /^\d+-3\.png$/.test(f))
  const taken = (shown[3] ?? []).find((f) => /^\d+-4\.pdf$/.test(f))
  assert.ok(other && taken, JSON.stringify(shown))
  assert.equal(sent.filter((y) => y.includes('proof, png')).length, 2)
  assert.ok(sent.some((y) => y.includes(other.replace(/\.png$/, ', png'))))
  assert.ok(log.some((l) => l.includes('another file named proof.png')))
  assert.ok(log.some((l) => l.includes('On My iPhone already has a file named taken.pdf')))
  await s.stop()
  assert.deepEqual(readdirSync(onMyIPhone), ['TAKEN.pdf'])
  assert.equal(readFileSync(join(onMyIPhone, 'TAKEN.pdf'), 'utf8'), 'theirs')
})

// Silent if wrong: a document handed to addMedia fails only on a device; files left in Download
// and Pictures pile up in the Files picker's Recent, run after run; a file pushed over the device's
// own, or removed at stop, loses it.
test('on Android a document is pushed to Download and a photo added, by their own names when free, and stop removes only them', async () => {
  const configDir = join(dir, 'android')
  mkdirSync(join(configDir, 'fixtures'), { recursive: true })
  writeFileSync(join(configDir, 'fixtures/document.pdf'), '%PDF-1.4')
  writeFileSync(join(configDir, 'fixtures/proof.png'), 'png')
  writeFileSync(join(configDir, 'fixtures/taken.pdf'), '%PDF-1.4')
  writeFileSync(adbLog, '')
  writeFileSync(taken, 'taken.pdf\n')
  const log: string[] = []
  const runDir = join(dir, 'android-run')
  const { s, sent } = session('android', configDir, runDir, log)
  const result = await s.step(
    files('document.pdf', 'proof.png', 'document.pdf', 'taken.pdf', 'proof.png'),
    {},
  )
  assert.deepEqual(result.ok, true, JSON.stringify(result))
  const calls = () =>
    readFileSync(adbLog, 'utf8')
      .split('\n')
      .filter((l) => /push|content|rm -f/.test(l))
  const during = calls()
  // Asked once per name, before anything is put on the device: the second document and the second
  // photo are the session's own names again, and are not asked about.
  const asked = during.filter((l) => l.includes('external/file'))
  assert.deepEqual(
    asked.map((l) => /LIKE '([^']*)'/.exec(l)?.[1]),
    ['document.pdf', 'proof.png', 'taken.pdf'],
  )
  assert.ok(asked[1]?.includes("[ -e '/sdcard/Pictures/proof.png' ]"))
  const pushes = during.filter((l) => l.includes(' push '))
  const copy = /push (\S+\/media\/\d+-1\/document\.pdf) /.exec(pushes[0] ?? '')?.[1] ?? ''
  // The same document again keeps its name: pushed over the session's own copy.
  const again = /push \S+\/media\/\d+-3\/document\.pdf \/sdcard\/Download\/document\.pdf$/.test(
    pushes[1] ?? '',
  )
  const other = /\/(\d+-4\.pdf)$/.exec(pushes[2] ?? '')?.[1] ?? ''
  assert.ok(copy && again && other, pushes.join('\n'))
  assert.equal(pushes.length, 3)
  // The document: pushed by its own name, scanned, found in the library's downloads.
  const at = during.indexOf(pushes[0] as string)
  assert.deepEqual(during.slice(at, at + 3), [
    `-s EMU-1 push ${copy} /sdcard/Download/document.pdf`,
    `-s EMU-1 shell content call --uri content://media --method scan_file --arg "$(realpath '/sdcard/Download/document.pdf')"`,
    `-s EMU-1 shell content query --uri content://media/external/downloads --projection _id:_display_name --where "_display_name='document.pdf'"`,
  ])
  assert.ok(copy.startsWith(join(runDir, 'media')))
  assert.ok(!sent.some((y) => y.includes('addMedia') && y.includes('.pdf')))
  assert.equal(sent.filter((y) => y.includes('text: document\\.pdf')).length, 2)
  // The device's own taken.pdf: never pushed over, never picked; the copy is numbered.
  assert.ok(
    !during.some((l) => l.includes('/sdcard/Download/taken.pdf') && !l.includes('external/file')),
  )
  assert.ok(!sent.some((y) => y.includes('taken')))
  assert.ok(log.some((l) => l.includes('the device already has a file named taken.pdf')))
  // The photo: addMedia by its own name, then the library's images have it. The same photo again
  // is numbered: addMedia would add a second photo by the name.
  assert.ok(sent.some((y) => y.includes('addMedia') && /\/\d+-2\/proof\.png/.test(y)))
  const photoAgain = sent.map((y) => /\/(\d+-5\.png)/.exec(y)?.[1]).find(Boolean) ?? ''
  assert.ok(photoAgain, sent.join('\n'))
  assert.ok(log.some((l) => l.includes('added a photo named proof.png')))
  assert.ok(during.some((l) => l.includes('external/images/media') && l.includes("'proof.png'")))
  // Nothing is removed while the run goes on; at stop, each file and its row, by its path.
  assert.ok(!during.some((l) => /delete|rm -f/.test(l)))
  await s.stop()
  assert.deepEqual(calls().slice(during.length), [
    `-s EMU-1 shell content delete --uri content://media/external/images/media --where "_data='$(realpath '/sdcard/Pictures/proof.png')'"; rm -f '/sdcard/Pictures/proof.png'`,
    `-s EMU-1 shell content delete --uri content://media/external/images/media --where "_data='$(realpath '/sdcard/Pictures/${photoAgain}')'"; rm -f '/sdcard/Pictures/${photoAgain}'`,
    `-s EMU-1 shell content delete --uri content://media/external/downloads --where "_data='$(realpath '/sdcard/Download/document.pdf')'"; rm -f '/sdcard/Download/document.pdf'`,
    `-s EMU-1 shell content delete --uri content://media/external/downloads --where "_data='$(realpath '/sdcard/Download/${other}')'"; rm -f '/sdcard/Download/${other}'`,
  ])
})
