// Which version of the sample this is (1 to 8), read from the API at app start, so one native
// build serves every version. Each version changes the sample on purpose, to give Trazo a history
// to show (catalog: "Versions of the sample"). There is no default: until the API answers, the app
// shows nothing and asks again, so it never runs a version the API did not give it. The API logs
// each read with the platform that made it, and `history/run.ts` checks those reads after a run.

import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from 'react'
import { Platform } from 'react-native'
import { apiBase } from './api'

let version = 0

/** The version read at start; for code outside components (the API calls). */
export function sampleVersion(): number {
  return version
}

/** One try: the version, or undefined when the API did not answer one within 3 s. */
async function readOnce(): Promise<number | undefined> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3000)
  try {
    const response = await fetch(`${apiBase()}/api/version?client=${Platform.OS}`, {
      signal: controller.signal,
    })
    const body = (await response.json()) as { version?: unknown }
    const v = Number(body.version)
    return Number.isInteger(v) && v >= 1 && v <= 8 ? v : undefined
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

/** Asks until the API answers; a slow first fetch (a cold emulator) only delays the start. */
async function readVersion(stopped: () => boolean): Promise<number | undefined> {
  for (;;) {
    const v = await readOnce()
    if (v !== undefined || stopped()) return v
    await new Promise((r) => setTimeout(r, 1000))
  }
}

const VersionContext = createContext(1)

/** Renders nothing until the version is known, so every screen sees the same version. */
export function VersionProvider({ children }: { children: ReactNode }) {
  const [loaded, setLoaded] = useState<number | null>(null)
  useEffect(() => {
    let stopped = false
    readVersion(() => stopped).then((v) => {
      if (v === undefined || stopped) return
      version = v
      setLoaded(v)
    })
    return () => {
      stopped = true
    }
  }, [])
  if (loaded === null) return null
  return createElement(VersionContext.Provider, { value: loaded }, children)
}

export function useVersion(): number {
  return useContext(VersionContext)
}
