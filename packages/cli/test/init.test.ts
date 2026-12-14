// `trazo init` in a folder: the files it writes are valid, name the app's own ids, and are never
// written over. A mistake here would greet every newcomer.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadConfig } from '@trazo/format'
import { writeFirstFiles } from '../src/init.ts'
import { check } from '../src/validate.ts'

test('init writes a valid config and flow with the ids of app.json, and changes nothing after', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-init-'))
  try {
    const expo = { scheme: 'shop', ios: { bundleIdentifier: 'com.example.shop' } }
    writeFileSync(join(dir, 'app.json'), JSON.stringify({ expo }))
    writeFileSync(join(dir, '.gitignore'), 'node_modules')
    writeFirstFiles(dir)
    const config = join(dir, 'flows.config.yaml')
    const checked = await check(config)
    assert.deepEqual(checked.diagnostics, [])
    assert.ok('flows' in checked && checked.flows.has('first-screen'))
    const { mobile } = loadConfig(config).targets
    assert.equal(mobile?.kind === 'app' && mobile.ios, 'com.example.shop')
    assert.equal(mobile?.kind === 'app' && mobile.scheme, 'shop')
    assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), 'node_modules\n.trazo/\n')

    writeFileSync(config, '# mine\n')
    writeFirstFiles(dir)
    assert.equal(readFileSync(config, 'utf8'), '# mine\n')
    assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), 'node_modules\n.trazo/\n')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
