// Every call the app makes to the sample API, one typed function each.
// A failed call (no network, or 503 while the API's test hook has the network down) sets the
// `offline` flag that the home screen shows; the next call that works clears it.

import { useSyncExternalStore } from 'react'
import { Platform } from 'react-native'

/** The API's address. Inside the Android emulator, 127.0.0.1 is the emulator itself: the host
 * machine is 10.0.2.2. `EXPO_PUBLIC_API_URL` overrides both. */
export function apiBase(): string {
  if (process.env.EXPO_PUBLIC_API_URL) return process.env.EXPO_PUBLIC_API_URL
  return Platform.OS === 'android' ? 'http://10.0.2.2:4010' : 'http://127.0.0.1:4010'
}

export type Category = 'repair' | 'paperwork' | 'health' | 'other'
export type Status =
  'new' | 'in-review' | 'needs-info' | 'approved' | 'scheduled' | 'attended' | 'closed'

export type RequestSummary = {
  id: number
  category: Category
  status: Status
  label: string
  updatedAt: string
}

export type RequestDetails = {
  id: number
  category: Category
  details: string
  status: Status
  label: string
  result?: 'approved' | 'not-approved'
  reason?: string
  photos: number
  questions?: string[]
  offices?: { id: string; name: string; at: string }[]
  office?: { id: string; name: string }
  appointmentAt?: string
  timeline: { label: string; at: string }[]
}

export type Message = { from: 'staff' | 'person' | 'system'; text: string; at: string }

export type NewPerson = {
  forWhom: 'me' | 'other'
  name: string
  otherName?: string
  idNumber: string
  idPhoto?: string
  phone: string
  email: string
  pin: string
}

export class ApiError extends Error {
  status: number
  constructor(status: number) {
    super(`API answered ${status}`)
    this.status = status
  }
}

let offline = false
const listeners = new Set<() => void>()

function setOffline(value: boolean): void {
  if (offline === value) return
  offline = value
  for (const listener of listeners) listener()
}

/** True after a call failed because of the network, until a call works again. */
export function useOffline(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => offline,
  )
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${apiBase()}${path}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? null : JSON.stringify(body),
    })
  } catch {
    setOffline(true)
    throw new ApiError(0)
  }
  setOffline(response.status === 503)
  if (!response.ok) throw new ApiError(response.status)
  return (response.status === 204 ? undefined : await response.json()) as T
}

export function register(person: NewPerson): Promise<{ id: number; name: string }> {
  return call('POST', '/api/people', person)
}

export function login(name: string, pin: string): Promise<{ id: number; name: string }> {
  return call('POST', '/api/login', { name, pin })
}

export function sendRequest(
  personId: number,
  category: Category,
  details: string,
  photos: string[],
): Promise<{ id: number; status: Status }> {
  return call('POST', '/api/requests', { personId, category, details, photos })
}

export function listRequests(personId: number): Promise<RequestSummary[]> {
  return call('GET', `/api/requests?personId=${personId}`)
}

export function getRequest(id: string): Promise<RequestDetails> {
  return call('GET', `/api/requests/${id}`)
}

export function getMessages(id: string): Promise<Message[]> {
  return call('GET', `/api/requests/${id}/messages`)
}

export function sendMessage(id: string, text: string): Promise<void> {
  return call('POST', `/api/requests/${id}/messages`, { text })
}

export function sendAnswers(id: string, answers: string[]): Promise<void> {
  return call('POST', `/api/requests/${id}/answers`, { answers })
}

export function chooseOffice(id: string, officeId: string): Promise<void> {
  return call('POST', `/api/requests/${id}/office`, { officeId })
}

export function rate(id: string, stars: number): Promise<void> {
  return call('POST', `/api/requests/${id}/rating`, { stars })
}

/** A test-clock time as people read it, in UTC so it never depends on the device: "2026-03-04 10:00". */
export function when(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
}

export const categoryNames: Record<Category, string> = {
  repair: 'Repair',
  paperwork: 'Paperwork',
  health: 'Health',
  other: 'Other',
}
