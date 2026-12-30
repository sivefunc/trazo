// biome-ignore-all lint/suspicious/noTemplateCurlyInString: flow files write values as ${name}, in plain strings.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { ResolvedStep, TargetConfig } from '@trazo/format'
import { runBackend } from '../src/backend.ts'
import { fillStep, shellQuote } from '../src/values.ts'

const at = { file: 'x.flow.yaml', line: 3, col: 5 }
const target = { name: 'api', kind: 'backend' } as TargetConfig

test('a value in run: is one shell word, whatever it holds', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-backend-'))
  try {
    const step: ResolvedStep = { on: 'api', flow: 'f', index: 1, at, run: 'printf %s ${v} > out' }
    for (const v of ["it's; touch pwned", '$(touch pwned)', 'a b  c', '`touch pwned`']) {
      const filled = fillStep(step, { v }, new Map())
      assert.equal(filled.run, `printf %s ${shellQuote(v)} > out`)
      const r = await runBackend(filled, target, dir)
      assert.equal(r.ok, true, r.error)
      assert.equal(readFileSync(join(dir, 'out'), 'utf8'), v)
      assert.equal(existsSync(join(dir, 'pwned')), false)
    }
    // A value that starts with `~/` is a path from the home folder, not a folder named `~`.
    const home = fillStep(step, { v: '~/a b; touch pwned' }, new Map())
    const r = await runBackend(home, target, dir)
    assert.equal(r.ok, true, r.error)
    assert.equal(readFileSync(join(dir, 'out'), 'utf8'), `${homedir()}/a b; touch pwned`)
    // Only run: is quoted; a value in a URL or a path goes in as it is.
    const open = fillStep(
      { on: 'site', flow: 'f', index: 2, at, open: '/r/${v}' },
      { v: 'a b' },
      new Map(),
    )
    assert.equal(open.open, '/r/a b')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a run: command that does not end is stopped, with what it started', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-backend-'))
  try {
    const step: ResolvedStep = {
      on: 'api',
      flow: 'f',
      index: 1,
      at,
      run: 'echo started; sleep 30 & echo $! > child; wait',
    }
    const started = Date.now()
    const r = await runBackend(step, target, dir, 300)
    assert.ok(Date.now() - started < 5000)
    assert.equal(r.ok, false)
    assert.match(r.error ?? '', /did not end within 0\.3 s and was stopped: started$/)
    const child = Number(readFileSync(join(dir, 'child'), 'utf8'))
    // Killed with its group, it is an orphan: on Linux its number is taken until init collects it, a
    // moment later.
    const until = Date.now() + 2000
    const there = () => {
      try {
        return process.kill(child, 0)
      } catch {
        return false
      }
    }
    while (there() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(there(), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a call gives up after its own timeout, and says so', async () => {
  const { createServer } = await import('node:http')
  const held: import('node:http').ServerResponse[] = []
  const server = createServer((_req, res) => held.push(res)) // never answers
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  try {
    const port = (server.address() as import('node:net').AddressInfo).port
    const api = { name: 'api', kind: 'backend', url: `http://127.0.0.1:${port}` } as TargetConfig
    const step: ResolvedStep = {
      on: 'api',
      flow: 'f',
      index: 1,
      at,
      call: { method: 'POST', path: '/reset', timeout: 200 },
    }
    const r = await runBackend(step, api, '.')
    assert.equal(r.ok, false)
    assert.match(r.error ?? '', /no answer from .*\/reset within 0\.2 s \(the call's `timeout`\)/)
    assert.ok(r.ms < 5000, `gave up after ${r.ms} ms`)
  } finally {
    for (const res of held) res.destroy()
    server.close()
  }
})

test('a call with wait asks again while the answer is an error, and stops at the first good one', async () => {
  const { createServer } = await import('node:http')
  let asked = 0
  const server = createServer((_req, res) => {
    asked++
    if (asked < 3) {
      res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not yet"}')
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"sent":true}')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  try {
    const port = (server.address() as import('node:net').AddressInfo).port
    const api = { name: 'api', kind: 'backend', url: `http://127.0.0.1:${port}` } as TargetConfig
    const step: ResolvedStep = {
      on: 'api',
      flow: 'f',
      index: 1,
      at,
      call: { method: 'GET', path: '/mailbox', wait: 5000 },
    }
    const r = await runBackend(step, api, '.')
    assert.equal(r.ok, true, r.error)
    assert.deepEqual(r.json, { sent: true })
    assert.equal(asked, 3)

    // Without wait, the first error is the answer; with a short wait, the last one.
    asked = -10
    const once = await runBackend({ ...step, call: { method: 'GET', path: '/mailbox' } }, api, '.')
    assert.equal(once.ok, false)
    assert.equal(asked, -9)
    const short = await runBackend(
      { ...step, call: { method: 'GET', path: '/mailbox', wait: 1200 } },
      api,
      '.',
    )
    assert.equal(short.ok, false)
    assert.match(short.error ?? '', /GET \/mailbox answered 404: \{"error":"not yet"\}/)
    assert.equal(asked, -6)
  } finally {
    server.close()
  }
})
