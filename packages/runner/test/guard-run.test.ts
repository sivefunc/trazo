// The deep-link guard inside a run, with a fake session whose pages are one-color PNGs.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { loadConfig, type ResolvedStep } from '@trazo/format'
import type { Provider, Session } from '@trazo/provider-api'
import { run, type StepRecord, type StoreWriter } from '../src/run.ts'

const root = mkdtempSync(join(tmpdir(), 'trazo-guard-'))
after(() => rmSync(root, { recursive: true, force: true }))

/** A 16×16 PNG of one gray: bigger than the pixel diff's smallest region (60 px). */
function png(gray: number): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (b: Buffer) => {
    let c = 0xffffffff
    for (const x of b) c = (crcTable[(c ^ x) & 0xff] as number) ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc(body), 8 + data.length)
    return out
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(16, 0)
  ihdr.writeUInt32BE(16, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 0 // grayscale
  const rows = Buffer.concat(
    Array.from({ length: 16 }, () => Buffer.from([0, ...Array<number>(16).fill(gray)])),
  )
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

test('a page that looks like its impossible twin is marked not-found, once per route', async () => {
  const dir = mkdtempSync(join(root, 'p-'))
  writeFileSync(
    join(dir, 'flows.config.yaml'),
    'targets:\n  mobile:\n    kind: app\n    web: http://127.0.0.1:1\n    deepLinkGuard: true\n',
  )
  mkdirSync(join(dir, 'flows'))
  const open = (screen: string, path: string) =>
    `  - on: mobile\n    screen: ${screen}\n    open: ${path}\n`
  writeFileSync(
    join(dir, 'flows', 'f.flow.yaml'),
    `name: f\ntitle: f\nsteps:\n${open('request', '/requests/1001')}${open('item', '/items/7')}${open('other', '/requests/52')}${open('login', '/login')}`,
  )
  const config = loadConfig(join(dir, 'flows.config.yaml'))
  // Every request page, real or not, shows the same "not found" page; items differ.
  const gray = (path: string) =>
    path.startsWith('/requests/') ? 200 : path === '/items/999999999' ? 30 : 120
  let page = ''
  const opened: string[] = []
  const session: Session = {
    profile: 'web-390',
    async relaunch() {
      page = ''
    },
    async step(s: ResolvedStep) {
      if (s.open !== undefined) {
        page = s.open
        opened.push(s.open)
      }
      return { ok: true, ms: 1 }
    },
    async screenshot() {
      return png(gray(page))
    },
    async tree() {
      return { role: 'group', children: [{ role: 'text', text: page, children: [] }] }
    },
    async read() {
      return ''
    },
    replay() {
      return undefined
    },
    async stop() {},
  }
  const provider: Provider = {
    async info() {
      return { name: 'fake', version: '1', platforms: ['web'], actions: [], selectors: ['text'] }
    },
    async start() {
      return session
    },
  }
  const steps: StepRecord[] = []
  const lines: string[] = []
  const store: StoreWriter = {
    dir: join(dir, 'store'),
    put: () => 'f'.repeat(64),
    createRun() {},
    addCommit() {},
    addFlowRun: () => 0,
    addStep: (_f, s) => void steps.push(s),
    finishFlowRun() {},
    finishRun() {},
  }
  const r = await run({
    config,
    flows: ['f'],
    platform: 'web',
    providers: { playwright: provider },
    store,
    arrivalMs: 300,
    settleMs: 300,
    log: (l) => lines.push(l),
  })
  assert.equal(r.result, 'ok')
  assert.deepEqual(
    steps.map((s) => `${s.screen} ${s.result} ${s.status ?? 'ok'}`),
    ['request ok not-found', 'item ok ok', 'other ok ok', 'login ok ok'],
  )
  // The guard opened each route's impossible twin once, then the real page again.
  assert.deepEqual(opened, [
    '/requests/1001',
    '/requests/999999999',
    '/requests/1001',
    '/items/7',
    '/items/999999999',
    '/items/7',
    '/requests/52',
    '/login',
  ])
  assert.ok(lines.some((l) => l.includes('/requests/:n') && l.includes('not-found')))
})
