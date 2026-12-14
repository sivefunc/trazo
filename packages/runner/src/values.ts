// Saved values: `${name}` in every string of a step, filled right before the step runs. A value
// that never arrived fails the step with its name; it is never sent on as
// `undefined` or "". In a `run:` command each value goes in as one shell word, quoted, so a
// value with spaces, quotes or `;` stays data and never becomes part of the command. A leading `~/`
// stays outside the quotes: the home folder, as in an `upload`'s `file`.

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

/** One shell word that `sh` reads back as `v`, a leading `~/` as the home folder. */
export function shellQuote(v: string): string {
  // Quoted, the shell would not expand it, and a command would make a folder named `~`.
  if (v.startsWith('~/')) return `~/${shellQuote(v.slice(2))}`
  return `'${v.replaceAll("'", `'\\''`)}'`
}

/**
 * Fills `${name}` in every string, deep, each value passed through `put`. Throws a ValueError
 * for an unknown or empty value.
 */
export function substitute<T>(
  value: T,
  values: Record<string, string>,
  saved: Map<string, number> = new Map(),
  put: (v: string) => string = (v) => v,
): T {
  if (typeof value === 'string') {
    return value.replace(NAME, (_m, name: string) => {
      const v = values[name]
      if (v !== undefined && v !== '') return put(v)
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
  if (Array.isArray(value)) return value.map((v) => substitute(v, values, saved, put)) as T
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, substitute(v, values, saved, put)]),
    ) as T
  }
  return value
}

/**
 * A step with its values filled in, quoted for the shell in `run:`. `at`, `flow` and `index`
 * are left as they are.
 */
export function fillStep(
  step: ResolvedStep,
  values: Record<string, string>,
  saved: Map<string, number>,
): ResolvedStep {
  const { at, flow, index, run, ...rest } = step
  const filled: ResolvedStep = { ...substitute(rest, values, saved), at, flow, index }
  if (run !== undefined) filled.run = substitute(run, values, saved, shellQuote)
  return filled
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

/**
 * Hides every secret in a text: each value becomes `<secret NAME>`, NAME its variable. The
 * longest goes first, so a secret that holds another is hidden whole. Also its JSON-escaped form,
 * as a replay file writes it, and its URL-encoded form, as a step's URL holds it.
 */
export function maskText(text: string, secrets: ReadonlyMap<string, string>): string {
  let out = text
  for (const [value, name] of [...secrets].sort((a, b) => b[0].length - a[0].length)) {
    const shown = `<secret ${name}>`
    out = out.replaceAll(value, shown)
    const escaped = JSON.stringify(value).slice(1, -1)
    if (escaped !== value) out = out.replaceAll(escaped, shown)
    // And as a URL carries it (`a%40example.test`), in either case of its escapes.
    const encoded = encodeURIComponent(value)
    if (encoded !== value) {
      out = out.replaceAll(encoded, shown)
      if (encoded.toLowerCase() !== encoded) out = out.replaceAll(encoded.toLowerCase(), shown)
    }
  }
  return out
}

/** Every string in a value, deep, with its secrets hidden; the value itself when none is in it. */
export function maskDeep<T>(value: T, secrets: ReadonlyMap<string, string>): T {
  if (secrets.size === 0) return value
  const masked = JSON.parse(
    JSON.stringify(value, (_k, v: unknown) => (typeof v === 'string' ? maskText(v, secrets) : v)),
  ) as T
  return JSON.stringify(masked) === JSON.stringify(value) ? value : masked
}
