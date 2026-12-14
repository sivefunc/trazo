// One state machine for the app and both sites. The label is what people see, everywhere.
// Every status change adds a timeline entry and a system message "Status: {label}" to the chat,
// both with the test clock's time.

import { type Category, type Offer, type Request, now, officeName, store } from './store.ts'

export const statuses = [
  { id: 'new', label: 'New' },
  { id: 'in-review', label: 'In review' },
  { id: 'needs-info', label: 'Needs info' },
  { id: 'approved', label: 'Approved' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'attended', label: 'Attended' },
  { id: 'closed', label: 'Closed' },
] as const

export type Status = (typeof statuses)[number]['id']
export type Actor = 'person' | 'staff' | 'partner'

/** Every allowed change, and who makes it. Anything else is refused. */
export const transitions: { from: Status; to: Status; by: Actor }[] = [
  { from: 'new', to: 'in-review', by: 'staff' }, // "Assign to me"
  { from: 'in-review', to: 'needs-info', by: 'staff' }, // "Ask for info"
  { from: 'needs-info', to: 'in-review', by: 'person' }, // the person answers the questions
  // Staff can decide on a new request without assigning it first.
  { from: 'new', to: 'approved', by: 'staff' }, // "Approve" with partner offices
  { from: 'in-review', to: 'approved', by: 'staff' },
  { from: 'new', to: 'closed', by: 'staff' }, // "Reject"
  { from: 'in-review', to: 'closed', by: 'staff' },
  { from: 'approved', to: 'scheduled', by: 'person' }, // the person picks an office
  { from: 'scheduled', to: 'attended', by: 'partner' }, // the partner office marks it
  { from: 'attended', to: 'closed', by: 'person' }, // the person rates it
]

/** The 5 questions staff can pick from in "Ask for info". */
export const questions = [
  'Since when has this been happening?',
  'Is anyone at risk?',
  'What have you tried so far?',
  'What is the best time to visit?',
  'Who else lives with you?',
]

export function label(status: Status): string {
  return statuses.find((s) => s.id === status)?.label ?? status
}

export function canMove(request: Request, to: Status, by: Actor): boolean {
  return transitions.some((t) => t.from === request.status && t.to === to && t.by === by)
}

/** Thrown for a change the table does not allow; the API answers 409. */
export class MoveError extends Error {}

function record(request: Request, text: string): void {
  request.timeline.push({ label: text, at: now() })
  request.messages.push({ from: 'system', text: `Status: ${text}`, at: now() })
  request.updatedAt = now()
}

export function move(request: Request, to: Status, by: Actor): void {
  if (!canMove(request, to, by)) {
    throw new MoveError(`${by} cannot move request ${request.id} from ${request.status} to ${to}`)
  }
  request.status = to
  record(request, label(to))
  if (by !== 'person') notifyPerson(request)
}

/** Tells the person's phone about a change someone else made. Tapping it opens the request. */
function notifyPerson(request: Request): void {
  const title = `Request #${request.id}: ${label(request.status)}`
  store.pushes.push({
    requestId: request.id,
    status: request.status,
    title,
    payload: JSON.stringify({
      aps: { alert: { title, body: 'Open it to see what is next.' } },
      // expo-notifications reads a push's data from its `body` key.
      body: { url: `/requests/${request.id}` },
    }),
    readyAt: Date.now() + 1000,
  })
}

// The actions below are the only way the API, the sites and the seeds change a request.

export function createRequest(
  personId: number,
  category: Category,
  details: string,
  photos: string[],
): Request {
  const request: Request = {
    id: store.nextRequestId++,
    personId,
    category,
    details,
    photos,
    status: 'new',
    timeline: [],
    messages: [],
    updatedAt: now(),
  }
  record(request, label('new'))
  store.requests.set(request.id, request)
  return request
}

export function assign(request: Request): void {
  move(request, 'in-review', 'staff')
}

/** `picked` holds question numbers, 1 to 5. */
export function askInfo(request: Request, picked: number[]): void {
  const asked = picked.map((n) => questions[n - 1]).filter((q) => q !== undefined)
  if (asked.length === 0) throw new MoveError('pick at least one question')
  move(request, 'needs-info', 'staff')
  request.questions = asked
  request.answers = []
  request.messages.push({
    from: 'staff',
    text: `We need more details. ${asked.join(' ')}`,
    at: now(),
  })
}

export function answer(request: Request, answers: string[]): void {
  move(request, 'in-review', 'person')
  request.answers = answers
}

/** Each chosen office gets one slot: two days after the approval, at 10:00 on the test clock. */
export function approve(request: Request, officeIds: string[]): void {
  if (officeIds.length === 0) throw new MoveError('pick at least one office')
  const day = new Date(now())
  day.setUTCDate(day.getUTCDate() + 2)
  day.setUTCHours(10, 0, 0, 0)
  move(request, 'approved', 'staff')
  request.offers = officeIds.map((id): Offer => ({
    id,
    name: officeName(id),
    at: day.toISOString(),
  }))
}

export function reject(request: Request, reason: string, category?: string): void {
  if (!canMove(request, 'closed', 'staff')) {
    throw new MoveError(`request ${request.id} cannot be rejected from ${request.status}`)
  }
  record(request, 'Not approved')
  move(request, 'closed', 'staff')
  request.result = 'not-approved'
  request.reason = reason
  if (category) request.reasonCategory = category
}

export function chooseOffice(request: Request, officeId: string): void {
  const offer = request.offers?.find((o) => o.id === officeId)
  if (!offer) throw new MoveError(`office ${officeId} was not offered for request ${request.id}`)
  move(request, 'scheduled', 'person')
  request.officeId = offer.id
  request.appointmentAt = offer.at
}

export function markAttended(request: Request): void {
  move(request, 'attended', 'partner')
}

export function rate(request: Request, stars: number): void {
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new MoveError('stars are 1 to 5')
  move(request, 'closed', 'person')
  request.result = 'approved'
  request.stars = stars
}
