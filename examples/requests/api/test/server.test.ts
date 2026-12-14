import assert from 'node:assert/strict'
import { test } from 'node:test'
import { api } from '../src/server.ts'
import { assign } from '../src/statuses.ts'
import { store } from '../src/store.ts'

const post = (path: string, body: Record<string, unknown> = {}) =>
  api('POST', path, new URLSearchParams(), body)

function ana(withRequests = false): number {
  assert.equal(post('/api/test/reset').status, 204)
  const preset = withRequests ? 'ana-with-requests' : 'ana'
  assert.equal(post('/api/test/seed', { preset }).status, 200)
  const login = post('/api/login', { name: 'Ana', pin: '1234' })
  return (login.json as { id: number }).id
}

test('a request needs details of at least 20 characters, as text', () => {
  const personId = ana()
  const send = (details: unknown) =>
    post('/api/requests', { personId, category: 'repair', details }).status
  assert.equal(send(undefined), 400)
  assert.equal(send(42), 400)
  assert.equal(send('   short text, padded     '), 400)
  assert.equal(send('The kitchen window does not close'), 200)
})

test('answers need one text for each question asked', () => {
  const personId = ana(true)
  const list = api('GET', '/api/requests', new URLSearchParams({ personId: String(personId) }), {})
  const asked = (list.json as { id: number; status: string }[]).find(
    (r) => r.status === 'needs-info',
  )
  assert.ok(asked)
  const path = `/api/requests/${asked.id}/answers`
  const questions = (
    api('GET', `/api/requests/${asked.id}`, new URLSearchParams(), {}).json as {
      questions: string[]
    }
  ).questions
  assert.equal(questions.length, 2)
  assert.equal(post(path, {}).status, 400)
  assert.equal(post(path, { answers: [] }).status, 400)
  assert.equal(post(path, { answers: ['one'] }).status, 400)
  assert.equal(post(path, { answers: ['one', 'two', 'three'] }).status, 400)
  assert.equal(post(path, { answers: ['one', 2] }).status, 400)
  // An empty answer is allowed, as in the app.
  assert.equal(post(path, { answers: ['one', ''] }).status, 204)
})

test('seeding Ana twice without a reset is refused', () => {
  ana()
  assert.equal(post('/api/test/seed', { preset: 'ana' }).status, 409)
  assert.equal(post('/api/test/reset').status, 204)
  assert.equal(post('/api/test/seed', { preset: 'ana' }).status, 200)
})

test('a change made by staff leaves a notification, a moment later', async () => {
  const personId = ana()
  const sent = post('/api/requests', {
    personId,
    category: 'repair',
    details: 'The kitchen window does not close',
  }).json as { id: number }
  const request = store.requests.get(sent.id)
  assert.ok(request)
  const read = (status: string) =>
    api(
      'GET',
      '/api/test/notification',
      new URLSearchParams({ requestId: String(sent.id), status }),
      {},
    )
  assert.equal(read('new').status, 404) // the person's own change: no notification
  assign(request)
  assert.equal(read('in-review').status, 404) // not sent yet
  await new Promise((r) => setTimeout(r, 1100))
  const push = read('in-review')
  assert.equal(push.status, 200)
  const { title, payload } = push.json as { title: string; payload: string }
  assert.equal(title, `Request #${sent.id}: In review`)
  assert.equal(JSON.parse(payload).body.url, `/requests/${sent.id}`)
})
