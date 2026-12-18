// The helper's side of the link with a fake Trazo: what a run would show only as a step that times out, or as two
// copies of an app taking the link from each other.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Link, REPLACED_MS, serve } from '../src/link.ts'
import type { AgentResult } from '../src/protocol.ts'

/** A link whose fetch answers from `answer` (path → status, in turn); it stops after `max` fetches. */
function fake(answer: (path: string, body: unknown) => number, max: number) {
  const seen: string[] = []
  const slept: number[] = []
  const link: Link = {
    url: 'http://127.0.0.1:8735',
    hello: { boot: 'b1', platform: 'ios', window: { width: 1, height: 1, scale: 1 } },
    fetch: async (url, init) => {
      const path = url.replace(/^http:\/\/[^/]+/, '').replace(/\?.*/, '')
      const body = init?.body === undefined ? undefined : JSON.parse(String(init.body))
      seen.push(`${path}${body && 'id' in body ? ` ${body.id}` : ''}`)
      const status = answer(path, body)
      if (status === 0) throw new Error('connection refused')
      return { status, json: async () => ({ cmd: 'ping', id: 7 }) }
    },
    sleep: async (ms) => {
      slept.push(ms)
    },
    handle: async (c): Promise<AgentResult> => ({ id: c.id, ok: true, value: 'pong' }),
    stop: () => seen.length >= max,
  }
  return { link, seen, slept }
}

test('a result whose post failed is posted again before the next ask, and the command is not run again', async () => {
  let results = 0
  let nexts = 0
  const { link, seen } = fake((path) => {
    if (path === '/agent/next') return ++nexts === 1 ? 200 : 204
    if (path === '/agent/result') return ++results === 1 ? 0 : 200
    return 200
  }, 7)
  let handled = 0
  const handle = link.handle
  link.handle = (c) => {
    handled++
    return handle(c)
  }
  await serve(link)
  assert.deepEqual(seen, [
    '/agent/hello',
    '/agent/next',
    '/agent/result 7', // lost on the way
    '/agent/hello',
    '/agent/result 7', // again, before asking for more
    '/agent/next',
    '/agent/next',
  ])
  assert.equal(handled, 1)
})

test('a start Trazo saw replaced does not take the link back; it says hello again later, for a later run', async () => {
  const { link, seen, slept } = fake(
    (path) => (path === '/agent/next' ? 410 : path === '/agent/hello' ? 410 : 200),
    3,
  )
  await serve(link)
  // Never a hello that is taken, never an ask in between: it waits.
  assert.deepEqual(seen, ['/agent/hello', '/agent/hello', '/agent/hello'])
  assert.deepEqual(slept, [REPLACED_MS, REPLACED_MS, REPLACED_MS])
})
