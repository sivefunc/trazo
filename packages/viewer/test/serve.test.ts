import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openStore } from '@trazo/store'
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

/** A POST from the viewer's own page, with a JSON body; the status and the answer. */
const post = (port: number, path: string, value: unknown) =>
  new Promise<{ status: number; body: string }>((ok, fail) => {
    const host = `127.0.0.1:${port}`
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path,
        headers: { host, origin: `http://${host}`, 'content-type': 'application/json' },
      },
      (res) => {
        let body = ''
        res.on('data', (b: Buffer) => {
          body += b.toString('utf8')
        })
        res.on('end', () => ok({ status: res.statusCode ?? 0, body }))
      },
    )
    req.on('error', fail)
    req.end(JSON.stringify(value))
  })

test('serve: accepting several screens is one write; a bad part writes nothing; undo takes all', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-serve-'))
  const { config } = await makeSample(dir)
  const s = await serve({ config, port: 0 })
  const accepted = () => {
    const store = openStore(join(dir, '.trazo'))
    try {
      return ['b', 'c'].map((n) => store.accepted('mobile', n, 'web-390')?.image ?? null)
    } finally {
      store.close()
    }
  }
  try {
    const port = Number(new URL(s.url).port)
    const b = { screen: 'mobile/b', profile: 'web-390' }
    const c = { screen: 'mobile/c', profile: 'web-390' }
    // The second part has no capture in run 3: nothing is written, not even the first.
    const bad = await post(port, '/api/accept', {
      run: 'run-3',
      parts: [b, { screen: 'mobile/nope', profile: 'web-390' }],
    })
    assert.equal(bad.status, 404)
    assert.deepEqual(accepted(), [null, null])

    assert.equal((await post(port, '/api/accept', { run: 'run-3', parts: [b, c] })).status, 200)
    const [ib, ic] = accepted()
    assert.ok(ib && ic)
    const model = JSON.parse(
      await new Promise<string>((ok) =>
        request({ host: '127.0.0.1', port, path: '/model.json' }, (res) => {
          let t = ''
          res.on('data', (x: Buffer) => {
            t += x.toString('utf8')
          })
          res.on('end', () => ok(t))
        }).end(),
      ),
    )
    assert.equal(model.accepted.length, 2)

    assert.equal((await post(port, '/api/unaccept', { run: 'run-3', parts: [b, c] })).status, 200)
    assert.deepEqual(accepted(), [null, null])
    assert.equal((await post(port, '/api/unaccept', { run: 'run-3', parts: [b, c] })).status, 404)
  } finally {
    await s.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

const getText = (port: number, path: string, method = 'GET') =>
  new Promise<{ status: number; body: string }>((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method }, (res) => {
      let body = ''
      res.on('data', (b: Buffer) => {
        body += b.toString('utf8')
      })
      res.on('end', () => ok({ status: res.statusCode ?? 0, body }))
    })
    req.on('error', fail)
    req.end()
  })

test('serve: labels only known screens and runs; HEAD has no body; new runs show without a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-serve-'))
  const { config } = await makeSample(dir)
  const s = await serve({ config, port: 0 })
  try {
    const port = Number(new URL(s.url).port)
    const label = (screen: string, from: string, to: string) =>
      post(port, '/api/label', {
        screen,
        profile: 'web-390',
        from,
        to,
        verdict: 'bug',
        reason: 'r',
      })
    assert.equal((await label('mobile/home', 'run-1', 'run-2')).status, 404)
    assert.equal((await label('mobile/b', 'a', 'b')).status, 404)
    assert.equal((await label('mobile/b', 'run-2', 'run-3')).status, 200)

    const head = await getText(port, '/model.json', 'HEAD')
    assert.equal(head.status, 200)
    assert.equal(head.body, '')

    const runsIn = async () =>
      (
        JSON.parse((await getText(port, '/model.json')).body) as { runs: { id: string }[] }
      ).runs.map((r) => r.id)
    assert.deepEqual(await runsIn(), ['run-1', 'run-2', 'run-3'])
    const store = openStore(join(dir, '.trazo'))
    store.createRun({
      id: 'run-4',
      started: '2026-12-04T10:00:00.000Z',
      machine: 'm',
      platform: 'web',
    })
    store.finishRun('run-4', 'ok', '2026-12-04T10:01:00.000Z')
    // A label written from outside (`trazo label`) too.
    store.addLabel({
      target: 'mobile',
      screen: 'b',
      profile: 'web-390',
      runA: 'run-1',
      runB: 'run-2',
      verdict: 'intended',
      reason: 'outside',
      labeledBy: 'agent',
      at: '2026-12-08T00:00:00.000Z',
    })
    store.close()
    assert.deepEqual(await runsIn(), ['run-1', 'run-2', 'run-3', 'run-4'])
    const model = JSON.parse((await getText(port, '/model.json')).body) as {
      labels: { reason: string }[]
    }
    assert.ok(model.labels.some((l) => l.reason === 'outside'))
  } finally {
    await s.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
