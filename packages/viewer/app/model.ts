/* The model is fetched before the first render, and again after a person accepts or labels. */
import type { Model } from '../src/model/types.ts'
import { setModel } from './data'

export async function loadModel(): Promise<void> {
  const res = await fetch('model.json', { cache: 'no-store' })
  if (!res.ok) throw new Error(`model.json: ${res.status} ${res.statusText}`)
  setModel((await res.json()) as Model)
}
