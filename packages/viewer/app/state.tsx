import { createContext, useContext, type MutableRefObject } from 'react'
import type { Change, Kind, ProfKey, Plat, Category } from './data'

export type View = 'overview' | 'map' | 'review' | 'screen' | 'flows' | 'runs' | 'agent'
export const VIEWS: View[] = ['overview', 'map', 'review', 'screen', 'flows', 'runs', 'agent']
export type Dir = 'RIGHT' | 'DOWN'
export type DiffMode = 'side' | 'swipe' | 'fade' | 'highlight'

export interface AppState {
  view: View
  from: number
  to: number
  prof: ProfKey
  theme: 'light' | 'dark'
  /* map */
  flow: string | null
  cat: Category | null
  search: string
  compare: boolean
  flips: Record<string, boolean>
  dir: Dir
  drawer: boolean
  /* the map shows the picked flow as a strip; "whole map" shows every screen */
  mapWhole: boolean
  /* screen */
  screen: string
  mode: DiffMode
  fade: number
  swipe: number
  /* review */
  rsel: number
  rscope: 'all' | 'cmp'
  rf: {
    status: 'open' | 'decided' | 'all'
    kind: Kind | 'all'
    label: 'all' | 'bug' | 'intended' | 'unlabeled'
    prof: ProfKey | 'site' | 'all'
  }
  decided: Record<string, 'accepted' | 'rejected'>
  /* flows */
  fd: { flow: string; from: number; to: number }
  /* runs */
  runs: { run: number; plat: Plat; step: number; flow: string }
}

export interface MapApi {
  flipAll(): void
  nextChange(d: number): void
  focusSearch(): void
  clear(): void
  zoom(f: number): void
}

export interface Ctx {
  s: AppState
  set(p: Partial<AppState> | ((s: AppState) => Partial<AppState>)): void
  go(v: View): void
  openScreen(n: string): void
  openChange(c: Change | string): void
  decide(id: string, how: 'accepted' | 'rejected'): void
  undo(id: string): void
  setCompare(f: number, t: number): void
  shift(d: number): void
  notify(
    msg: string,
    desc?: string,
    variant?: 'default' | 'success' | 'danger' | 'warning' | 'accent',
  ): void
  mapApi: MutableRefObject<MapApi | null>
  openHelp(): void
}
export const AppCtx = createContext<Ctx>(null as unknown as Ctx)
export const useApp = () => useContext(AppCtx)
