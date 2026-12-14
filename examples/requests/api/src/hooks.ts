// The test hooks under /api/test/. Flows call them through the `api` target to put the sample in
// a known state; `version` picks which version of the sample is served. They keep working while
// the network is "down".

import {
  approve,
  askInfo,
  assign,
  chooseOffice,
  createRequest,
  markAttended,
  rate,
} from './statuses.ts'
import { type ApiReply, addPerson, type Person, reset, store } from './store.ts'

/** 204 when done; `seed` answers the person it made, and 409 when it would add a second Ana. */
export function testHook(path: string, body: Record<string, unknown>): ApiReply {
  if (path === '/api/test/reset') {
    reset()
    return { status: 204 }
  }
  if (path === '/api/test/seed') {
    if (body.preset !== 'ana' && body.preset !== 'ana-with-requests') return { status: 400 }
    // Seeding twice without a reset would add a second Ana, and logging in would pick either.
    if ([...store.people.values()].some((p) => p.name === 'Ana')) return { status: 409 }
    const { id, name, pin } = seedAna(body.preset === 'ana-with-requests')
    return { status: 200, json: { id, name, pin } }
  }
  if (path === '/api/test/clock') {
    const at = new Date(String(body.at))
    if (Number.isNaN(at.getTime())) return { status: 400 }
    store.clock = at.toISOString()
    return { status: 204 }
  }
  if (path === '/api/test/version') {
    const v = body.version
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 8) return { status: 400 }
    store.version = v
    return { status: 204 }
  }
  if (path === '/api/test/network') {
    if (typeof body.down !== 'boolean') return { status: 400 }
    store.networkDown = body.down
    return { status: 204 }
  }
  return { status: 404 }
}

/**
 * The notification sent when the request got to `status`: its title, and its payload as text. 404
 * until the queue has sent it, so a flow asks with `wait:`.
 */
export function lastPush(query: URLSearchParams): ApiReply {
  const push = store.pushes
    .filter((p) => p.requestId === Number(query.get('requestId')))
    .filter((p) => p.status === query.get('status'))
    .at(-1)
  if (!push || push.readyAt > Date.now()) return { status: 404, json: { error: 'not sent yet' } }
  return { status: 200, json: { title: push.title, payload: push.payload } }
}

/** Person "Ana" / PIN 1234; with requests, also one New, one Needs info and one Closed. */
function seedAna(withRequests: boolean): Person {
  const ana = addPerson({
    forWhom: 'me',
    name: 'Ana',
    idNumber: '0-0000-0000',
    phone: '0000 0000',
    email: 'ana@example.org',
    pin: '1234',
  })
  if (!withRequests) return ana

  createRequest(ana.id, 'repair', 'The kitchen window does not close', [])

  const needsInfo = createRequest(ana.id, 'paperwork', 'I lost the papers of my house', [])
  assign(needsInfo)
  askInfo(needsInfo, [1, 3])

  const closed = createRequest(ana.id, 'health', 'I need help getting to my check-ups', [])
  assign(closed)
  approve(closed, ['north'])
  chooseOffice(closed, 'north')
  markAttended(closed)
  rate(closed, 5)
  return ana
}
