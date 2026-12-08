import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { whoListens } from '../src/servers.ts'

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
