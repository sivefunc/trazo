// Saved values: `${name}` in every string of a step, filled right before the step runs. A value
// that never arrived fails the step with its name; it is never sent on as
// `undefined` or "".

import type { ResolvedStep } from '@trazo/format'

export class ValueError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValueError'
  }
}

const NAME = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g

/** Which step (its index) saves each value first, so an error can point at it. */
export function savers(steps: ResolvedStep[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const s of steps)
    for (const name of Object.keys(s.save ?? {})) if (!out.has(name)) out.set(name, s.index)
  return out
}

/** Fills `${name}` in every string, deep. Throws a ValueError for an unknown or empty value. */
export function substitute<T>(
  value: T,
  values: Record<string, string>,
  saved: Map<string, number> = new Map(),
): T {
  if (typeof value === 'string') {
    return value.replace(NAME, (_m, name: string) => {
      const v = values[name]
      if (v !== undefined && v !== '') return v
      const by = saved.get(name)
      const where =
        by === undefined
          ? 'no step of this flow saves it.'
          : `the step that saves it is step ${by}.`
      throw new ValueError(
        `The value \`${name}\` is ${v === '' ? 'empty' : 'not saved yet'}; ${where}`,
      )
    }) as T
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, values, saved)) as T
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, substitute(v, values, saved)]),
    ) as T
  }
  return value
}

/** A step with its values filled in. `at`, `flow` and `index` are left as they are. */
export function fillStep(
  step: ResolvedStep,
  values: Record<string, string>,
  saved: Map<string, number>,
): ResolvedStep {
  const { at, flow, index, ...rest } = step
  return { ...substitute(rest, values, saved), at, flow, index }
}

/** A dot path into a JSON answer: "id", "items.0.id". Undefined when nothing is there. */
export function atPath(json: unknown, path: string): unknown {
  let cur: unknown = json
  for (const part of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return cur
}

/** A JSON value as a saved value: text as is, numbers and booleans as text, others as JSON. */
export function asValue(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return JSON.stringify(v)
}
