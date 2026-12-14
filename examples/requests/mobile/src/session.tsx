// Who is logged in, and the answers of the registration and of the new request while they are
// being filled in. The person is kept on the device, so a restarted app is still logged in; the
// answers are kept in memory only.

import 'expo-sqlite/localStorage/install' // `localStorage` on iOS and Android; the browser has its own
import { createContext, type ReactNode, useContext, useState } from 'react'
import type { Category, NewPerson } from './api'

export type Person = { personId: number; name: string }
export type RequestDraft = { category: Category; details: string; photos: string[] }

const emptyRegistration: NewPerson = {
  forWhom: 'me',
  name: '',
  idNumber: '',
  phone: '',
  email: '',
  pin: '',
}
const emptyDraft: RequestDraft = { category: 'other', details: '', photos: [] }

type Session = {
  person: Person | null
  setPerson: (person: Person | null) => void
  registration: NewPerson
  updateRegistration: (answers: Partial<NewPerson>) => void
  draft: RequestDraft
  updateDraft: (answers: Partial<RequestDraft>) => void
  clearDraft: () => void
}

const KEY = 'person'

function savedPerson(): Person | null {
  return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Person | null
}

const SessionContext = createContext<Session | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [person, keepPerson] = useState(savedPerson)
  const [registration, setRegistration] = useState(emptyRegistration)
  const [draft, setDraft] = useState(emptyDraft)
  function setPerson(next: Person | null) {
    if (next) localStorage.setItem(KEY, JSON.stringify(next))
    else localStorage.removeItem(KEY)
    keepPerson(next)
  }
  const session: Session = {
    person,
    setPerson,
    registration,
    updateRegistration: (answers) => setRegistration((r) => ({ ...r, ...answers })),
    draft,
    updateDraft: (answers) => setDraft((d) => ({ ...d, ...answers })),
    clearDraft: () => setDraft(emptyDraft),
  }
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>
}

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession needs SessionProvider')
  return session
}
