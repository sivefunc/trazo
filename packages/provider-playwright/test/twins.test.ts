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
<div inert style="position: absolute; top: 300px; left: 0; z-index: 3"><button class="row" data-testid="row-2" onclick="say('inerte')">Dos</button></div>
<div style="position: absolute; top: 400px; left: 0; z-index: 3"><button class="row" data-testid="row-2" onclick="say('viva')">Dos</button></div>
<div style="position: absolute; top: 760px; left: -300px; width: 400px; z-index: 5"><button class="row" data-testid="row-4" onclick="say('afuera')">Cuatro</button></div>
<div style="position: absolute; top: 760px; left: 120px; width: 400px; z-index: 5"><button class="row" data-testid="row-4" onclick="say('adentro')">Cuatro</button></div>
<div tabindex="0" data-testid="celda" style="position: absolute; top: 560px; left: 250px; z-index: 6; padding: 12px" onclick="say('celda')"><span style="pointer-events: none; font-size: 24px">😀</span></div>
<div id="a" style="position: absolute; top: 500px; left: 0; z-index: 3; background: #fff; width: 400px; height: 90px">
  <button class="row" data-testid="row-3" onclick="say('a')">Tres</button></div>
<button data-testid="cambiar" style="position: absolute; top: 620px; left: 20px; z-index: 5" onclick="cambiar()">Cambiar</button>
<div inert style="position: absolute; top: 680px; left: 0; z-index: 5"><p data-testid="solo-inerte">Inerte</p></div>
<script>function say(t) { document.querySelector('[data-testid=state]').textContent = t }
// As a tab bar on the web, with the race of a real one: at once the tab left is covered (the new one
// is drawing over it), a moment later it is marked inert, and the new tab's row shows after that.
function cambiar() {
  const tapa = document.createElement('div')
  tapa.style.cssText = 'position: absolute; top: 500px; left: 0; z-index: 4; width: 400px; height: 90px'
  document.body.append(tapa)
  setTimeout(() => { document.getElementById('a').inert = true }, 300)
  setTimeout(() => {
    tapa.remove()
    document.body.insertAdjacentHTML('beforeend', '<div style="position: absolute; top: 500px; left: 0; z-index: 4; background: #fff; width: 400px; height: 90px"><button class="row" data-testid="row-3" onclick="say(\\'b\\')">Tres</button></div>')
  }, 600)
}</script>`

test('of two twins with one id, the one on top and not inert is tapped; one with no twin is found as before', async () => {
  const server = createServer((_q, s) => {
    s.setHeader('content-type', 'text/html; charset=utf-8')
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
    // An inert twin, in plain sight, gives way to the one that is not (a tab kept out of use is inert).
    const live = await session.step(
      {
        on: 'app',
        flow: 'f',
        index: 3,
        at,
        do: [{ tap: { id: 'row-2' } }],
        expect: [{ text: { of: { id: 'state' }, equals: 'viva' } }],
      },
      {},
    )
    assert.equal(live.ok, true, live.error)
    // Right after a tab changes, the tap finds the row of the tab left (covered, then inert) and must
    // look again for the new tab's row instead of holding on to that one until it times out.
    const changed = await session.step(
      {
        on: 'app',
        flow: 'f',
        index: 4,
        at,
        do: [{ tap: { id: 'cambiar' } }, { tap: { id: 'row-3' } }],
        expect: [{ text: { of: { id: 'state' }, equals: 'b' } }, { notVisible: { id: 'solo-inerte' } }],
      },
      {},
    )
    assert.equal(changed.ok, true, changed.error)
    // Of two twins, the one whose middle is beside the window (a screen kept half out at the left)
    // gives way to the one in it.
    const beside = await session.step(
      {
        on: 'app',
        flow: 'f',
        index: 5,
        at,
        do: [{ tap: { id: 'row-4' } }],
        expect: [{ text: { of: { id: 'state' }, equals: 'adentro' } }],
      },
      {},
    )
    assert.equal(beside.ok, true, beside.error)
    // A label that takes no pointer, inside a pressable that is a plain div (no role, so Playwright does not
    // retarget the click to it): the tap on its text presses the holder.
    const label = await session.step(
      {
        on: 'app',
        flow: 'f',
        index: 6,
        at,
        do: [{ tap: '😀' }],
        expect: [{ text: { of: { id: 'state' }, equals: 'celda' } }],
      },
      {},
    )
    assert.equal(label.ok, true, label.error)
  } finally {
    await session.stop()
    await new Promise((r) => server.close(r))
    rmSync(runDir, { recursive: true, force: true })
  }
})
