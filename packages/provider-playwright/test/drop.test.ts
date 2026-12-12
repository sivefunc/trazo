// `drop`, `restart` and `link` in a real headless Chromium. Silent if wrong: a drop the page never
// received still "ran", a 150 MB file read into Node's memory works until a machine runs short, and
// a restart that cleared the app's data (or kept its page) still lands on a screen.

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { promisify } from 'node:util'
import type { Action, ResolvedStep } from '@trazo/format'
import type { Session } from '@trazo/provider-api'
import { playwrightProvider } from '../src/index.ts'
import { replayScript } from '../src/replay.ts'

// A chat that takes dropped files, a box that takes none, and a box under a cover. Every page shows
// what the app kept (localStorage), what the tab kept (sessionStorage), and where it started.
const page = `<!doctype html><title>t</title>
<p data-testid="state"></p>
<div data-testid="chat" style="width:300px;height:120px;border:1px solid">Messages</div>
<div data-testid="plain" style="width:300px;height:60px">No drops here</div>
<div style="position:relative;width:300px;height:60px">
  <div data-testid="covered">Under the cover</div>
  <div style="position:absolute;inset:0;background:white">Cover</div>
</div>
<p data-testid="dropped">nothing</p>
<p data-testid="events"></p>
<button data-testid="save">Save</button>
<script>
  const $ = (id) => document.querySelector('[data-testid=' + id + ']')
  const show = () => $('state').textContent = 'at=' + location.pathname + ' ls=' + (localStorage.getItem('session') ?? 'none') + ' ss=' + (sessionStorage.getItem('tab') ?? 'none')
  show()
  $('save').onclick = () => { localStorage.setItem('session', 'kept'); sessionStorage.setItem('tab', 'kept'); show() }
  const chat = $('chat')
  chat.addEventListener('dragover', (e) => e.preventDefault())
  chat.addEventListener('drop', (e) => {
    e.preventDefault()
    const f = e.dataTransfer.files[0]
    $('dropped').textContent = f.name + ' ' + f.size + ' ' + e.dataTransfer.types.join(',')
  })
  $('plain').addEventListener('drop', () => { $('dropped').textContent = 'dropped where nothing is taken' })
  // The page sees only the drag: never the events of the file input Trazo fills.
  for (const type of ['change', 'input', 'dragenter', 'dragover', 'dragleave', 'drop'])
    document.addEventListener(type, () => { $('events').textContent += type + ' ' }, true)
</script>`

const dir = mkdtempSync(join(tmpdir(), 'trazo-drop-'))
const server = createServer((_q, s) => {
  s.setHeader('content-type', 'text/html')
  s.end(page)
})
let base = ''
let session: Session
before(async () => {
  writeFileSync(join(dir, 'note.pdf'), '%PDF-1.4 synthetic')
  // 150 MB with no bytes on the disk (sparse): what matters is that Node never reads it.
  writeFileSync(join(dir, 'big.mp4'), '')
  truncateSync(join(dir, 'big.mp4'), 150 * 1024 * 1024)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  session = await playwrightProvider().start({ name: 'app', kind: 'app', web: base }, 'web', {
    runDir: dir,
    configDir: dir,
    log: () => {},
  })
})
after(async () => {
  await session?.stop()
  await new Promise((r) => server.close(r))
  rmSync(dir, { recursive: true, force: true })
})

const at = { file: 'd.flow.yaml', line: 1, col: 1 }
let index = 0
const step = (actions: Action[], expect: ResolvedStep['expect'] = []): ResolvedStep => ({
  on: 'app',
  flow: 'd',
  index: ++index,
  at,
  do: actions,
  expect,
})
const reads = (id: string, equals: string) => [{ text: { of: { id }, equals } }]

test('a file dropped on the chat reaches it as a person drops one: dragenter, dragover, drop', async () => {
  await session.relaunch()
  const r = await session.step(
    step(
      [{ drop: { on: { id: 'chat' }, file: 'note.pdf' } }],
      [...reads('dropped', 'note.pdf 18 Files'), ...reads('events', 'dragenter dragover drop')],
    ),
    {},
  )
  assert.equal(r.ok, true, r.error)
})

test('a 150 MB file is dropped by its path: Node never holds it', async () => {
  await session.relaunch()
  const before = process.memoryUsage().arrayBuffers
  const r = await session.step(
    step(
      [{ drop: { on: { id: 'chat' }, file: join(dir, 'big.mp4') } }],
      reads('dropped', `big.mp4 ${150 * 1024 * 1024} Files`),
    ),
    {},
  )
  assert.equal(r.ok, true, r.error)
  const grew = (process.memoryUsage().arrayBuffers - before) / 1024 / 1024
  assert.ok(grew < 20, `Node's buffers grew ${grew.toFixed(1)} MB`)
})

test('a drop where the page takes none, or on a covered element, fails the step saying why', async () => {
  await session.relaunch()
  const plain = await session.step(step([{ drop: { on: { id: 'plain' }, file: 'note.pdf' } }]), {})
  assert.equal(plain.ok, false)
  assert.equal(
    plain.error,
    'Action 1, drop note.pdf on #plain: the page takes no drop there: its dragover was not cancelled (preventDefault), so a browser would not drop.',
  )
  const covered = await session.step(
    step([{ drop: { on: { id: 'covered' }, file: 'note.pdf' } }]),
    {},
  )
  assert.equal(
    covered.error,
    'Action 1, drop note.pdf on #covered: another element covers it at its middle (div there).',
  )
  const missing = await session.step(step([{ drop: { on: { id: 'chat' }, file: 'gone.pdf' } }]), {})
  assert.equal(
    missing.error,
    `Action 1: The file \`gone.pdf\` to drop is not there (${join(dir, 'gone.pdf')}).`,
  )
  // Neither reached the page as a drop.
  const r = await session.step(
    step([], [...reads('dropped', 'nothing'), ...reads('events', 'dragenter dragover dragleave')]),
    {},
  )
  assert.equal(r.ok, true, r.error)
})

test('restart keeps what the app keeps and starts at the start; link opens the path the same way', async () => {
  await session.relaunch()
  const saved = await session.step(
    step([{ tap: { id: 'save' } }], reads('state', 'at=/ ls=kept ss=kept')),
    {},
  )
  assert.equal(saved.ok, true, saved.error)
  // sessionStorage is the page's (the tab's): a cold start loses it, as an app loses its memory.
  const restarted = await session.step(
    step([{ restart: true }], reads('state', 'at=/ ls=kept ss=none')),
    {},
  )
  assert.equal(restarted.ok, true, restarted.error)
  const linked = await session.step(
    step(
      [{ tap: { id: 'save' } }, { link: { path: '/requests/7', app: 'closed' } }],
      reads('state', 'at=/requests/7 ls=kept ss=none'),
    ),
    {},
  )
  assert.equal(linked.ok, true, linked.error)
  assert.equal(linked.url, `${base}requests/7`)
  // The next flow still starts from nothing.
  await session.relaunch()
  const fresh = await session.step(step([], reads('state', 'at=/ ls=none ss=none')), {})
  assert.equal(fresh.ok, true, fresh.error)
})

test('the replay script drops, restarts and opens the link as the run did', async () => {
  const steps: ResolvedStep[] = [
    step(
      [{ drop: { on: { id: 'chat' }, file: 'note.pdf' } }],
      reads('dropped', 'note.pdf 18 Files'),
    ),
    step([{ tap: { id: 'save' } }, { restart: true }], reads('state', 'at=/ ls=kept ss=none')),
    step(
      [{ link: { path: '/requests/7', app: 'closed' } }],
      reads('state', 'at=/requests/7 ls=kept ss=none'),
    ),
  ]
  const script = replayScript([steps], {
    target: 'app',
    base,
    viewport: { width: 390, height: 844 },
    mobile: true,
    configDir: dir,
  })
  // Next to this package, so that the script finds `playwright` as a person's copy would.
  const file = join(import.meta.dirname, `../.replay-drop-${process.pid}.mjs`)
  writeFileSync(file, script)
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [file])
    assert.match(stdout, /ok\n$/)
  } finally {
    rmSync(file, { force: true })
  }
})
