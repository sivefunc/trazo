import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { serve } from '../src/server/serve.ts'
import { makeSample } from './fixture.ts'

/** A raw request, so the path and the headers go out exactly as written. */
const ask = (port: number, method: string, path: string, headers: Record<string, string> = {}) =>
  new Promise<number>((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      res.resume()
      res.on('end', () => ok(res.statusCode ?? 0))
    })
    req.on('error', fail)
    req.end(method === 'POST' ? '{}' : undefined)
  })

test('serve: a bad URL, another host name and a write without the page are refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-serve-'))
  const { config } = await makeSample(dir)
  const s = await serve({ config, port: 0 })
  try {
    const port = Number(new URL(s.url).port)
    const own = { host: `127.0.0.1:${port}` }
    assert.equal(await ask(port, 'GET', '/model.json', own), 200)
    assert.equal(await ask(port, 'GET', '/%E0%A4%A', own), 400)
    assert.equal(await ask(port, 'GET', '/model.json', own), 200, 'still up after a bad URL')
    assert.equal(await ask(port, 'GET', '/model.json', { host: `evil.example:${port}` }), 403)
    const evil = { host: `evil.example:${port}`, origin: `http://evil.example:${port}` }
    assert.equal(
      await ask(port, 'POST', '/api/label', { ...evil, 'content-type': 'application/json' }),
      403,
    )
    assert.equal(
      await ask(port, 'POST', '/api/label', { ...own, 'content-type': 'application/json' }),
      403,
    )
    assert.equal(await ask(port, 'GET', '/objects/..%2fstore.sqlite', own), 404)
  } finally {
    await s.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
