// Two tabs of a tab bar in a real headless Chromium: the visited one stays laid out under the one
// shown, at the same place, with the same test ids. A defect here shows as a tap that times out on
// the hidden tab's row (Playwright calls it visible: it has a box and no `visibility: hidden`).

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { playwrightProvider } from '../src/index.ts'

// The first tab in the document is under the second one, which covers it with its own background.
const PAGE = `<!doctype html><title>t</title><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body { margin: 0 } .tab { position: absolute; inset: 40px 0 0 0; background: #fff }
.row { display: block; margin: 20px; padding: 14px; width: 300px }</style>
<p data-testid="state" style="margin: 0; height: 40px">none</p>
<div class="tab" style="z-index: 1"><button class="row" data-testid="row-1" onclick="say('tareas')">Uno</button>
  <button class="row" data-testid="solo-abajo" onclick="say('abajo')">Abajo</button></div>
<div class="tab" style="z-index: 2"><button class="row" data-testid="row-1" onclick="say('cases')">Uno</button></div>
<script>function say(t) { document.querySelector('[data-testid=state]').textContent = t }</script>`

test('of two twins with one id, the one on top is tapped; one with no twin is found as before', async () => {
  const server = createServer((_q, s) => {
    s.setHeader('content-type', 'text/html')
    s.end(PAGE)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const runDir = mkdtempSync(join(tmpdir(), 'trazo-twins-'))
  const session = await playwrightProvider().start(
    { name: 'app', kind: 'app', web: `http://127.0.0.1:${port}/` },
    'web',
    { runDir, configDir: runDir, log: () => {} },
  )
  const at = { file: 'f.flow.yaml', line: 1, col: 1 }
  try {
    await session.relaunch()
    const tap = await session.step(
      {
        on: 'app',
        flow: 'f',
        index: 1,
        at,
        do: [{ tap: { id: 'row-1' } }],
        expect: [{ text: { of: { id: 'state' }, equals: 'cases' } }],
      },
      {},
    )
    assert.equal(tap.ok, true, tap.error)
    // Under the shown tab with no twin: still found, as before (a person cannot touch it either,
    // but dropping it is only for twins).
    const alone = await session.step(
      { on: 'app', flow: 'f', index: 2, at, expect: [{ visible: { id: 'solo-abajo' } }] },
      {},
    )
    assert.equal(alone.ok, true, alone.error)
  } finally {
    await session.stop()
    await new Promise((r) => server.close(r))
    rmSync(runDir, { recursive: true, force: true })
  }
})
