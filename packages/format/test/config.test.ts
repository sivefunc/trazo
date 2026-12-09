import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ConfigError, type Diagnostic, loadConfig } from '../src/index.ts'

/** The config with one server whose `ready:` is the given YAML; its diagnostics, or the config. */
function withReady(ready: string) {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-config-'))
  try {
    const file = join(dir, 'flows.config.yaml')
    writeFileSync(
      file,
      `servers:\n  - name: api\n    command: node api.ts\n    ready: ${ready}\ntargets:\n  api: { kind: backend, url: http://127.0.0.1:4010/api }\n`,
    )
    try {
      return { config: loadConfig(file), diagnostics: [] as Diagnostic[] }
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e
      return { config: undefined, diagnostics: e.diagnostics }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('`ready` is still a plain URL', () => {
  const { config, diagnostics } = withReady('http://127.0.0.1:4010/api/health')
  assert.deepEqual(diagnostics, [])
  assert.equal(config?.servers?.[0]?.ready, 'http://127.0.0.1:4010/api/health')
})

test('`ready` can name the status and the text the answer must have', () => {
  const { config, diagnostics } = withReady(
    `{ url: http://127.0.0.1:4010/api/health, status: 200, contains: '"ok":true' }`,
  )
  assert.deepEqual(diagnostics, [])
  assert.deepEqual(config?.servers?.[0]?.ready, {
    url: 'http://127.0.0.1:4010/api/health',
    status: 200,
    contains: '"ok":true',
  })
  assert.deepEqual(withReady('{ url: http://127.0.0.1:4010/ }').diagnostics, [])
})

test('a bad `ready` object is refused, each key with its own message', () => {
  const messages = (ready: string) => withReady(ready).diagnostics.map((d) => d.message)
  assert.deepEqual(messages('{ url: http://x/, status: 99 }'), [
    'Server 1, `ready`, `status` must be at least 100.',
  ])
  assert.deepEqual(messages('{ url: http://x/, status: 600 }'), [
    'Server 1, `ready`, `status` must be at most 599.',
  ])
  assert.deepEqual(messages(`{ url: http://x/, status: '200' }`), [
    'Server 1, `ready`, `status` must be a whole number.',
  ])
  assert.deepEqual(messages(`{ url: http://x/, contains: '' }`), [
    'Server 1, `ready`, `contains` must not be empty.',
  ])
  assert.deepEqual(messages('{ status: 200 }'), ['Server 1, `ready` is missing `url`.'])
  assert.deepEqual(messages('{ url: http://x/, body: ok }'), [
    'Unknown key `body` in server 1, `ready`.',
  ])
})
