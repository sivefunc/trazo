// Which version of the sample this is (1 to 8), read from the API once at app start, so one
// native build serves every version. Each version changes the sample on purpose, to give Trazo a
// history to show (catalog: "Versions of the sample"). 1 when the API cannot be read.

import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from 'react'
import { apiBase } from './api'

let version = 1

/** The version read at start; for code outside components (the API calls). */
export function sampleVersion(): number {
  return version
}

async function readVersion(): Promise<number> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3000)
  try {
    const response = await fetch(`${apiBase()}/api/version`, { signal: controller.signal })
    const body = (await response.json()) as { version?: unknown }
    const v = Number(body.version)
    return Number.isInteger(v) && v >= 1 && v <= 8 ? v : 1
  } catch {
    return 1
  } finally {
    clearTimeout(timer)
  }
}

const VersionContext = createContext(1)

/** Renders nothing until the version is known, so every screen sees the same version. */
export function VersionProvider({ children }: { children: ReactNode }) {
  const [loaded, setLoaded] = useState<number | null>(null)
  useEffect(() => {
    readVersion().then((v) => {
      version = v
      setLoaded(v)
    })
  }, [])
  if (loaded === null) return null
  return createElement(VersionContext.Provider, { value: loaded }, children)
}

export function useVersion(): number {
  return useContext(VersionContext)
}
