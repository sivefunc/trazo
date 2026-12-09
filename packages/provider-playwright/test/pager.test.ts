// A pager in a real headless Chromium: its other pages are mounted beside the window. A defect here
// shows as a tap that times out on the button of a page already left behind, or a landmark found
// on a page nobody sees.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { findAllBy } from '@trazo/provider-api'
import { playwrightProvider } from '../src/index.ts'

// Three pages of 390 px in a row; the track is moved so the middle one fills the window.
const PAGE = `<!doctype html><title>t</title><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body { margin: 0; overflow: hidden } .track { display: flex; width: 1170px; transform: translateX(-390px) }
.page { width: 390px; flex: none; height: 600px }</style>
<p data-testid="state">none</p>
<div style="overflow: hidden; width: 100%"><div class="track">
  <div class="page"><h2>Primera</h2><button data-testid="next" onclick="say('first')">Siguiente</button></div>
  <div class="page"><h2>Segunda</h2><button data-testid="next" onclick="say('second')">Siguiente</button></div>
  <div class="page"><h2>Tercera</h2><button data-testid="next" onclick="say('third')">Siguiente</button></div>
</div></div>
<script>function say(t) { document.querySelector('[data-testid=state]').textContent = t }</script>`

test("a pager's pages beside the window are not tapped and not in the tree", async () => {
  const server = createServer((_q, s) => {
    s.setHeader('content-type', 'text/html')
    s.end(PAGE)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const runDir = mkdtempSync(join(tmpdir(), 'trazo-pager-'))
  const session = await playwrightProvider().start(
    { name: 'app', kind: 'app', web: `http://127.0.0.1:${port}/` },
    'web',
    { runDir, configDir: runDir, log: () => {} },
  )
  const at = { file: 'f.flow.yaml', line: 1, col: 1 }
  try {
    await session.relaunch()
    const byId = await session.step(
      {
        on: 'app',
        flow: 'f',
        index: 1,
        at,
        do: [{ tap: { id: 'next' } }],
        expect: [{ text: { of: { id: 'state' }, equals: 'second' } }],
      },
      {},
    )
    assert.equal(byId.ok, true, byId.error)
    const byText = await session.step(
      {
        on: 'app',
        flow: 'f',
        index: 2,
        at,
        expect: [{ visible: 'Segunda' }, { notVisible: 'Primera' }, { notVisible: 'Tercera' }],
      },
      {},
    )
    assert.equal(byText.ok, true, byText.error)
    const tree = await session.tree()
    assert.equal(findAllBy(tree, { id: 'next' }).length, 1, 'one button: the middle page')
    assert.equal(findAllBy(tree, { text: 'Primera' }).length, 0)
  } finally {
    await session.stop()
    await new Promise((r) => server.close(r))
    rmSync(runDir, { recursive: true, force: true })
  }
})
