import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createServers, whoListens } from '../src/servers.ts'

const hasLsof = spawnSync('lsof', ['-v']).error === undefined

test(
  'a server already up is named by its pid and folder',
  { skip: !hasLsof },
  async () => {
    const server = createServer((_q, s) => s.end('ok'))
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('no port')
      assert.equal(
        await whoListens(`http://127.0.0.1:${address.port}/health`),
        `pid ${process.pid} in ${process.cwd()}`,
      )
      assert.equal(await whoListens('http://example.com/'), undefined)
    } finally {
      await new Promise((r) => server.close(r))
    }
  },
)

/** A local HTTP server for one test; `use` gets its base URL. */
async function withServer(handler: RequestListener, use: (base: string) => Promise<void>) {
  const server = createServer(handler)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no port')
    await use(`http://127.0.0.1:${address.port}`)
  } finally {
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
  }
}

const logDir = () => mkdtempSync(join(tmpdir(), 'trazo-servers-log-'))

test('a server already up with the expected answer is used as it is', async () => {
  await withServer(
    (_q, s) => s.end(JSON.stringify({ ok: true })),
    async (base) => {
      const lines: string[] = []
      const dir = logDir()
      const servers = createServers(dir, dir, (l) => lines.push(l))
      try {
        // `exit 1` would fail the start if it ran: the server already up is used instead.
        await servers.start([
          {
            name: 'api',
            command: 'exit 1',
            ready: { url: `${base}/api/health`, status: 200, contains: '"ok":true' },
          },
        ])
        assert.equal(lines.length, 1)
        assert.match(
          lines[0] ?? '',
          /^server api: already up at http:\/\/127\.0\.0\.1:\d+\/api\/health.*; this run did not start it, and uses it as it is$/,
        )
      } finally {
        await servers.stop()
        rmSync(dir, { recursive: true, force: true })
      }
    },
  )
})

test('something else answering at `ready` stops the run, naming what answered', async () => {
  await withServer(
    (_q, s) => {
      s.statusCode = 404
      s.end('not here')
    },
    async (base) => {
      const dir = logDir()
      const servers = createServers(dir, dir, () => {})
      const url = `${base}/api/health`
      const who = hasLsof ? ` (pid ${process.pid} in ${process.cwd()})` : ''
      try {
        await assert.rejects(
          servers.start([
            { name: 'api', command: 'exit 1', ready: { url, status: 200, contains: '"ok":true' } },
          ]),
          {
            message: `Something else answers at ${url}${who}: status 404 and a body without \`"ok":true\`, but the config expects status 200 and a body that contains \`"ok":true\`. Stop it or change the port.`,
          },
        )
      } finally {
        await servers.stop()
        rmSync(dir, { recursive: true, force: true })
      }
    },
  )
})

test('a server the run starts is waited for until its body has the expected text', async () => {
  // 503 first, so the run starts the command; then 200 without the text, then with it.
  const answers: [number, string][] = [
    [503, 'starting'],
    [503, 'starting'],
    [200, '{"ok":false}'],
  ]
  let asked = 0
  await withServer(
    (_q, s) => {
      asked++
      const [status, body] = answers.shift() ?? [200, '{"ok":true}']
      s.statusCode = status
      s.end(body)
    },
    async (base) => {
      const lines: string[] = []
      const dir = logDir()
      const servers = createServers(dir, dir, (l) => lines.push(l))
      try {
        await servers.start([
          {
            name: 'api',
            command: 'sleep 30',
            ready: { url: `${base}/api/health`, contains: '"ok":true' },
          },
        ])
        assert.equal(asked, 4)
        assert.match(lines[0] ?? '', /^server api: started \(pid \d+\), waiting for /)
        assert.equal(lines.at(-1), 'server api: up')
      } finally {
        await servers.stop()
        rmSync(dir, { recursive: true, force: true })
      }
    },
  )
})
