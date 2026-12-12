// `open:` on a site whose page keeps loading: an image that never arrives must not stop the step.
// A defect here shows only on deployed sites, where a slow image held the `load` event past the timeout.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { playwrightProvider } from '../src/index.ts'

test('a step opens a page whose image never arrives, and its landmarks decide', async () => {
  const hanging: ServerResponse[] = []
  const server = createServer((q, s) => {
    if (q.url === '/slow.png') {
      hanging.push(s) // never answered: the page's `load` event never fires
      return
    }
    s.setHeader('content-type', 'text/html')
    s.end('<!doctype html><title>t</title><p data-testid="ready">ready</p><img src="/slow.png">')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const runDir = mkdtempSync(join(tmpdir(), 'trazo-open-'))
  const session = await playwrightProvider().start(
    { name: 'site', kind: 'site', url: `http://127.0.0.1:${port}/` },
    'web',
    { runDir, configDir: runDir, log: () => {} },
  )
  try {
    const at = { file: 'f.flow.yaml', line: 1, col: 1 }
    const started = Date.now()
    const opened = await session.step(
      {
        on: 'site',
        flow: 'f',
        index: 1,
        at,
        open: '/page',
        expect: [{ visible: { id: 'ready' } }],
      },
      {},
    )
    assert.equal(opened.ok, true, opened.error)
    assert.ok(Date.now() - started < 10000, `took ${Date.now() - started} ms`)
  } finally {
    for (const s of hanging) s.destroy()
    await session.stop()
    await new Promise((r) => server.close(r))
    rmSync(runDir, { recursive: true, force: true })
  }
})

test("a target's openTimeout is how long a page may take to open", async () => {
  // The document itself arrives after 1.5 s, as a deployed site over a slow link.
  const server = createServer((q, s) => {
    setTimeout(
      () => {
        s.setHeader('content-type', 'text/html')
        s.end('<!doctype html><title>t</title><p data-testid="ready">ready</p>')
      },
      q.url === '/slow' ? 1500 : 0,
    )
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const runDir = mkdtempSync(join(tmpdir(), 'trazo-open-'))
  const at = { file: 'f.flow.yaml', line: 1, col: 1 }
  const opens = async (openTimeout: number) => {
    const session = await playwrightProvider().start(
      { name: 'site', kind: 'site', url: `http://127.0.0.1:${port}/`, openTimeout },
      'web',
      { runDir, configDir: runDir, log: () => {} },
    )
    try {
      return await session.step({ on: 'site', flow: 'f', index: 1, at, open: '/slow' }, {})
    } finally {
      await session.stop()
    }
  }
  try {
    const short = await opens(500)
    assert.equal(short.ok, false)
    assert.match(short.error ?? '', /Could not open \/slow/)
    const long = await opens(5000)
    assert.equal(long.ok, true, long.error)
  } finally {
    await new Promise((r) => server.close(r))
    rmSync(runDir, { recursive: true, force: true })
  }
})
