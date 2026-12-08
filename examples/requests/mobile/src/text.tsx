// The large-text switch of the profile screen. `Title` and `Field` multiply their font size by
// `useTextScale()` while it is on.

import { createContext, type ReactNode, useContext, useState } from 'react'

const LargeText = createContext<{ large: boolean; setLarge: (large: boolean) => void }>({
  large: false,
  setLarge: () => {},
})

export function LargeTextProvider({ children }: { children: ReactNode }) {
  const [large, setLarge] = useState(false)
  return <LargeText.Provider value={{ large, setLarge }}>{children}</LargeText.Provider>
}

export function useLargeText() {
  return useContext(LargeText)
}

export function useTextScale(): number {
  return useContext(LargeText).large ? 1.4 : 1
}
