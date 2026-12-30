// Whether a step's scroll moved anything, on pages in a real headless Chromium. A defect here is silent: a
// scroll that did nothing would pass for one that did, or a good one would fail as "did not change".

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Action } from '@trazo/format'
import { playwrightProvider } from '../src/index.ts'

const rows = Array.from({ length: 40 }, (_, i) => `<p style="height: 60px">Row ${i + 1}</p>`).join(
  '',
)
const PAGES: Record<string, string> = {
  '/long': `<header style="position: sticky; top: 0">Shop</header>${rows}`,
  '/smooth': `<style>html { scroll-behavior: smooth }</style>${rows}`,
  '/list': `<h1>List</h1><div style="position: fixed; inset: 100px 0; overflow: auto">${rows}</div>`,
  '/moves': `<style>@keyframes up { to { transform: translateY(-90px) } }</style><p>One</p>
<p style="animation: up 1s steps(3) infinite">News</p>`,
}
const down: Action = { scroll: 'down' }

test('a scroll counts when the page or a list in it moved, and not when nothing did', async () => {
  const server = createServer((q, s) => {
    s.setHeader('content-type', 'text/html; charset=utf-8')
    s.end(`<!doctype html><title>t</title>${PAGES[q.url ?? ''] ?? ''}`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const runDir = mkdtempSync(join(tmpdir(), 'trazo-scroll-'))
  const session = await playwrightProvider().start(
    { name: 'app', kind: 'app', web: `http://127.0.0.1:${port}/` },
    'web',
    { runDir, configDir: runDir, log: () => {} },
  )
  const at = { file: 'f.flow.yaml', line: 1, col: 1 }
  const cases: [open: string, actions: Action[], moved: boolean][] = [
    ['/long', [down], true],
    ['/long', [{ swipe: 'up' }, { wait: { ms: 1 } }], true],
    ['/long', [{ scroll: { to: 'Row 40' } }], true],
    ['/smooth', [{ scroll: { to: 'Row 40' } }], true],
    ['/list', [{ scroll: { to: 'Row 40' } }], true],
    ['/long', [{ scroll: { to: 'Shop' } }], false],
    ['/long', [{ scroll: 'up' }], false],
    ['/moves', [down], false],
    ['/long', [down, { tap: 'Shop' }], false],
    ['/long', [], false],
  ]
  try {
    await session.relaunch()
    for (const [i, [open, actions, moved]] of cases.entries()) {
      const step = { on: 'app', flow: 'f', index: i + 1, at, open, do: actions }
      assert.equal((await session.step(step, {})).error, undefined)
      // The page scrolls a moment after the wheel; one that does not is given the same time.
      let scrolled = false
      for (const until = Date.now() + 500; !scrolled && Date.now() < until;)
        scrolled = (await session.scrolled?.()) ?? false
      assert.equal(scrolled, moved, `${open} ${JSON.stringify(actions)}`)
    }
  } finally {
    await session.stop()
    server.close()
    rmSync(runDir, { recursive: true, force: true })
  }
})
