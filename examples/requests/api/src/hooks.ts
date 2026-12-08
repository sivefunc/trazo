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
import { addPerson, reset, store } from './store.ts'

/** Answers an HTTP status code: 204 when done, 409 when seeding would add a second Ana. */
export function testHook(path: string, body: Record<string, unknown>): number {
  if (path === '/api/test/reset') {
    reset()
    return 204
  }
  if (path === '/api/test/seed') {
    if (body.preset !== 'ana' && body.preset !== 'ana-with-requests') return 400
    // Seeding twice without a reset would add a second Ana, and logging in would pick either.
    if ([...store.people.values()].some((p) => p.name === 'Ana')) return 409
    seedAna(body.preset === 'ana-with-requests')
    return 204
  }
  if (path === '/api/test/clock') {
    const at = new Date(String(body.at))
    if (Number.isNaN(at.getTime())) return 400
    store.clock = at.toISOString()
    return 204
  }
  if (path === '/api/test/version') {
    const v = body.version
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 8) return 400
    store.version = v
    return 204
  }
  if (path === '/api/test/network') {
    if (typeof body.down !== 'boolean') return 400
    store.networkDown = body.down
    return 204
  }
  return 404
}

/** Person "Ana" / PIN 1234; with requests, also one New, one Needs info and one Closed. */
function seedAna(withRequests: boolean): void {
  const ana = addPerson({
    forWhom: 'me',
    name: 'Ana',
    idNumber: '0-0000-0000',
    phone: '0000 0000',
    email: 'ana@example.org',
    pin: '1234',
  })
  if (!withRequests) return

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
}
