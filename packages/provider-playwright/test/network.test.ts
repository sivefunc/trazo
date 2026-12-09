// `network.allow` in a real headless Chromium against a local server: a request to a host not on
// the list must never leave the browser. A defect here would be silent: the run would still pass
// while it reached a host it should not have.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { passes, playwrightProvider } from '../src/index.ts'

test('a URL passes only to a listed host; data:, blob: and about: reach no host', () => {
  const allow = new Set(['127.0.0.1', 'localhost'])
  const ok = (url: string) => passes(new URL(url), allow)
  assert.equal(ok('http://127.0.0.1:4010/api?x=1'), true)
  assert.equal(ok('https://LOCALHOST/'), true)
  assert.equal(ok('ws://localhost:8081/hot'), true)
  assert.equal(ok('https://example.test/'), false)
  assert.equal(ok('http://127.0.0.2/'), false)
  assert.equal(ok('file:///etc/hosts'), false)
  for (const url of ['data:text/plain,x', 'blob:http://example.test/1', 'about:blank'])
    assert.equal(ok(url), true, url)
})

test('requests to other hosts are aborted and logged without their query; the listed host loads', async () => {
  // What the server saw, host header and path: a blocked request must never show here.
  const seen: string[] = []
  const server = createServer((q, s) => {
    seen.push(`${q.headers.host} ${q.url}`)
    if (q.url === '/') {
      const other = `localhost:${port}` // the same server under a host not on the list
      s.setHeader('content-type', 'text/html')
      s.end(`<!doctype html><title>t</title>
<p data-testid="state">waiting</p>
<button data-testid="open-popup" onclick="window.open('http://blocked.invalid/popup?q=typed-value')">Open</button>
<script>
  fetch('/allowed?x=1').then((r) => r.text()).then((t) => { document.querySelector('[data-testid=state]').textContent = t })
  fetch('http://${other}/leak?secret=typed-value').catch(() => {})
  try { new WebSocket('ws://${other}/socket?token=typed-value') } catch {}
  document.body.append(Object.assign(document.createElement('img'), { src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }))
</script>`)
    } else if (q.url?.startsWith('/allowed')) s.end('loaded')
    else s.end('should not be reached')
  })
  server.on('upgrade', (q, socket) => {
    seen.push(`${q.headers.host} upgrade ${q.url}`)
    socket.destroy()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const runDir = mkdtempSync(join(tmpdir(), 'trazo-network-'))
  const lines: string[] = []
  const session = await playwrightProvider().start(
    { name: 'site', kind: 'site', url: `http://127.0.0.1:${port}/` },
    'web',
    { runDir, configDir: runDir, log: (l) => lines.push(l), network: { allow: ['127.0.0.1'] } },
  )
  try {
    const at = { file: 'f.flow.yaml', line: 1, col: 1 }
    await session.relaunch()
    const tapped = await session.step(
      {
        on: 'site',
        flow: 'f',
        index: 1,
        at,
        do: [{ tap: { id: 'open-popup' } }],
        expect: [{ text: { of: { id: 'state' }, equals: 'loaded' } }],
      },
      {},
    )
    assert.equal(tapped.ok, true, tapped.error)
    const blocked = () => lines.filter((l) => l.startsWith('blocked: '))
    for (let i = 0; i < 40 && blocked().length < 3; i++)
      await new Promise((r) => setTimeout(r, 100))
    assert.deepEqual(blocked().sort(), [
      `blocked: GET http://blocked.invalid/popup`,
      `blocked: GET http://localhost:${port}/leak`,
      `blocked: GET ws://localhost:${port}/socket`,
    ])
    assert.ok(!lines.join('\n').includes('typed-value'), 'a query reached the log')

    // The step's console lines carry them too (a failing step returns them).
    const failed = await session.step(
      {
        on: 'site',
        flow: 'f',
        index: 2,
        at,
        expect: [{ visible: { id: 'nowhere' }, timeout: 100 }],
      },
      {},
    )
    assert.equal(failed.ok, false)
    for (const l of blocked()) assert.ok(failed.log?.includes(l), `${l} is not in the step's lines`)
    assert.ok(!(failed.log ?? []).join('\n').includes('typed-value'))

    assert.deepEqual(session.blocked?.(), { localhost: 2, 'blocked.invalid': 1 })
    assert.deepEqual(
      seen.map((s) => s.replace(String(port), 'PORT')),
      ['127.0.0.1:PORT /', '127.0.0.1:PORT /allowed?x=1'],
    )
  } finally {
    await session.stop()
    await new Promise((r) => server.close(r))
    rmSync(runDir, { recursive: true, force: true })
  }
})
