// An app's relaunch in a real headless Chromium: each flow starts from nothing the last one left.
// A defect here shows as a flow that starts on another flow's screen (a draft resumed on load).

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { playwrightProvider } from '../src/index.ts'

test("an app's relaunch drops localStorage, IndexedDB and what the page wrote while unloading", async () => {
  const server = createServer((_q, s) => {
    s.setHeader('content-type', 'text/html')
    s.end(`<!doctype html><title>t</title>
<p data-testid="state">reading</p>
<button data-testid="write">Write</button>
<script>
  const show = async () => {
    const dbs = (await indexedDB.databases()).length
    document.querySelector('[data-testid=state]').textContent = 'ls=' + (localStorage.getItem('draft') ?? 'none') + ' idb=' + dbs
  }
  show()
  let draft = null
  document.querySelector('[data-testid=write]').onclick = () => {
    draft = 'left-behind'
    localStorage.setItem('draft', draft)
    indexedDB.open('store').onsuccess = show
  }
  // An app that saves its draft as the page goes away.
  addEventListener('pagehide', () => { if (draft) localStorage.setItem('draft', draft) })
</script>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const runDir = mkdtempSync(join(tmpdir(), 'trazo-relaunch-'))
  const session = await playwrightProvider().start(
    { name: 'app', kind: 'app', web: `http://127.0.0.1:${port}/` },
    'web',
    { runDir, configDir: runDir, log: () => {} },
  )
  const at = { file: 'f.flow.yaml', line: 1, col: 1 }
  const state = (index: number, equals: string, tap = false) =>
    session.step(
      {
        on: 'app',
        flow: 'f',
        index,
        at,
        ...(tap ? { do: [{ tap: { id: 'write' } }] } : {}),
        expect: [{ text: { of: { id: 'state' }, equals } }],
      },
      {},
    )
  try {
    await session.relaunch()
    const wrote = await state(1, 'ls=left-behind idb=1', true)
    assert.equal(wrote.ok, true, wrote.error)
    await session.relaunch()
    const fresh = await state(2, 'ls=none idb=0')
    assert.equal(fresh.ok, true, fresh.error)
  } finally {
    await session.stop()
    await new Promise((r) => server.close(r))
    rmSync(runDir, { recursive: true, force: true })
  }
})
