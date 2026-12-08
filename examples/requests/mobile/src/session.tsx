// Who is logged in, and the answers of the registration and of the new request while they are
// being filled in. Kept in memory only, on purpose: a restarted app is back at the welcome screen,
// which makes a restart visible to tests.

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

const SessionContext = createContext<Session | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [person, setPerson] = useState<Person | null>(null)
  const [registration, setRegistration] = useState(emptyRegistration)
  const [draft, setDraft] = useState(emptyDraft)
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
