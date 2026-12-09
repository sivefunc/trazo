// A step's `localStorage` in a real headless Chromium: the pairs reach the page the step opens, whatever the page
// that was there before does as it goes away. A defect here shows as a site that lands on its login although the
// flow wrote a session (the page before it cleared the session on its way out).

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { playwrightProvider } from '../src/index.ts'

test("a step's localStorage survives the page before it clearing its session as it leaves", async () => {
  // Every page shows the stored session, and clears it as it goes away: like a login guard that found no
  // session and is on its way to the login page.
  const server = createServer((_q, s) => {
    s.setHeader('content-type', 'text/html')
    s.end(`<!doctype html><title>t</title>
<p data-testid="session">reading</p>
<iframe src="about:blank"></iframe>
<script>
  document.querySelector('[data-testid=session]').textContent = 'session=' + (localStorage.getItem('session') ?? 'none')
  addEventListener('pagehide', () => localStorage.removeItem('session'))
</script>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const runDir = mkdtempSync(join(tmpdir(), 'trazo-storage-'))
  const session = await playwrightProvider().start(
    { name: 'site', kind: 'site', url: `http://127.0.0.1:${port}/` },
    'web',
    { runDir, configDir: runDir, log: () => {} },
  )
  const at = { file: 'f.flow.yaml', line: 1, col: 1 }
  const sees = (
    index: number,
    equals: string,
    extra: { open?: string; localStorage?: Record<string, string> },
  ) =>
    session.step(
      {
        on: 'site',
        flow: 'f',
        index,
        at,
        ...extra,
        expect: [{ text: { of: { id: 'session' }, equals } }],
      },
      {},
    )
  try {
    await session.relaunch()
    const opened = await sees(1, 'session=abc', {
      localStorage: { session: 'abc' },
      open: '/deals/1',
    })
    assert.equal(opened.ok, true, opened.error)
    // Without `open`, the same page loads again with the pairs.
    const reloaded = await sees(2, 'session=def', { localStorage: { session: 'def' } })
    assert.equal(reloaded.ok, true, reloaded.error)
    // The pairs go in once: the next page the step did not open finds what the last one left (here, nothing).
    const later = await sees(3, 'session=none', { open: '/deals/2' })
    assert.equal(later.ok, true, later.error)
  } finally {
    await session.stop()
    await new Promise((r) => server.close(r))
    rmSync(runDir, { recursive: true, force: true })
  }
})
