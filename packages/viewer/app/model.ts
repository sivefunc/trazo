/* The model is fetched once, before the first render. */
import type { Model } from '../src/model/types.ts'
import { setModel } from './data'

export async function loadModel(): Promise<void> {
  const res = await fetch('model.json', { cache: 'no-store' })
  if (!res.ok) throw new Error(`model.json: ${res.status} ${res.statusText}`)
  setModel((await res.json()) as Model)
}
