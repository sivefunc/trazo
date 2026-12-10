// `upload` through the iOS Files picker, in a session with a fake Maestro and a fake `xcrun` on
// the PATH: the file goes into the simulator's On My iPhone, and `stop` takes it out again.

import assert from 'node:assert/strict'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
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
