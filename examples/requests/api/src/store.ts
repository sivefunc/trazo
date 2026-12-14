// The sample's whole state, in memory. `POST /api/test/reset` empties it, but keeps the version.
// `now()` is the only source of time for the API and both sites: the test clock never moves on its
// own, only through `POST /api/test/clock`, so every run of a flow sees the same dates.

import type { Status } from './statuses.ts'

export type Category = 'repair' | 'paperwork' | 'health' | 'other'

export type Person = {
  id: number
  forWhom: 'me' | 'other'
  name: string
  otherName?: string
  idNumber: string
  idPhoto?: string
  phone: string
  email: string
  pin: string
  survey?: unknown
}

export type Message = { from: 'staff' | 'person' | 'system'; text: string; at: string }

/** A partner office's slot for one approved request. */
export type Offer = { id: string; name: string; at: string }

export type Request = {
  id: number
  personId: number
  category: Category
  details: string
  /** Base64 images, as the app sends them. */
  photos: string[]
  status: Status
  /** Set when the request is closed: rated after the appointment, or rejected by staff. */
  result?: 'approved' | 'not-approved'
  reason?: string
  /** v6 (catalog row 6): the back office picks a category when it rejects a request. */
  reasonCategory?: string
  questions?: string[]
  answers?: string[]
  offers?: Offer[]
  officeId?: string
  appointmentAt?: string
  stars?: number
  timeline: { label: string; at: string }[]
  messages: Message[]
  updatedAt: string
}

/**
 * A push notification the API would have sent to the person's phone. It is kept here instead: a
 * test has no push service. `payload` is the APNs body, as text. A queue "sends" it a second after
 * the change, as a real backend does, so `readyAt` is the machine's time, not the test clock's.
 */
export type Push = {
  requestId: number
  status: Status
  title: string
  payload: string
  readyAt: number
}

/** A login of the back office (staff) or of the partner site (one per office). */
export type Account = { name: string; pin: string }

/** What an API call answers, without HTTP. */
export type ApiReply = { status: number; json?: unknown }

/** One `GET /api/version`: which version it answered, to which client (the app's platform). */
export type VersionRead = { n: number; version: number; client: string }

export const START_CLOCK = '2026-03-02T15:00:00.000Z'
const FIRST_ID = 1001

/** The partner offices. From v7 (catalog row 7) the center office has a long name. */
export function offices(): { id: string; name: string }[] {
  return [
    { id: 'north', name: 'North office' },
    {
      id: 'center',
      name:
        store.version >= 7
          ? 'Center office for families and elders, second floor, building B, next to the market'
          : 'Center office',
    },
    { id: 'south', name: 'South office' },
  ]
}

/** `SAMPLE_VERSION` (1 to 8) at start, else 1. */
function startVersion(): number {
  const v = Number(process.env.SAMPLE_VERSION)
  return Number.isInteger(v) && v >= 1 && v <= 8 ? v : 1
}

export const store = {
  /** Which version of the sample to serve (catalog: "Versions of the sample"). Survives reset. */
  version: startVersion(),
  /** Every version read since the API started, in order; survives reset. `history/run.ts`
   * checks that the app ran the version it asked for. */
  versionReads: [] as VersionRead[],
  clock: START_CLOCK,
  networkDown: false,
  nextPersonId: FIRST_ID,
  nextRequestId: FIRST_ID,
  people: new Map<number, Person>(),
  requests: new Map<number, Request>(),
  pushes: [] as Push[],
  staff: [] as Account[],
  /** Partner logins; the name is the office id. */
  partners: [] as Account[],
  /** Site sessions: cookie value to account name. */
  sessions: new Map<string, { site: 'backoffice' | 'partner'; name: string }>(),
}

export function now(): string {
  return store.clock
}

export function reset(): void {
  store.clock = START_CLOCK
  store.networkDown = false
  store.nextPersonId = FIRST_ID
  store.nextRequestId = FIRST_ID
  store.people.clear()
  store.requests.clear()
  store.pushes = []
  store.sessions.clear()
  store.staff = [{ name: 'staff', pin: '2468' }]
  store.partners = [{ name: 'north', pin: '1357' }]
}

export function addPerson(fields: Omit<Person, 'id'>): Person {
  const person = { ...fields, id: store.nextPersonId++ }
  store.people.set(person.id, person)
  return person
}

export function officeName(id: string): string {
  return offices().find((office) => office.id === id)?.name ?? id
}

reset()
