// The sample shows every key of the format (docs/design/sample.md): a
// key added to a schema fails here until a flow or the config of examples/requests/ uses it, or it
// is listed in `notShown` with its reason. Silent otherwise: a feature with no example looks done.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { parse } from 'yaml'
import { configSchema, flowSchema } from '../src/index.ts'

const sample = join(import.meta.dirname, '../../../examples/requests')

/** Keys the sample leaves out on purpose, and why. What hangs from one is left out with it. */
const notShown: Record<string, string> = {
  'config: providers': 'each platform has one provider so far, and it is the default',
  'config: publishSince': 'the sample cuts only its production exports, in that environment',
  'config: publishUrl': 'only production is hosted, and it names its own address',
  'config: startView': 'the sample opens on the overview, the default',
  'config: targets.*.resetKeychain': 'the sample keeps nothing in the keychain',
  'flow: permissions.calendar': 'the app asks only for photos and the camera',
  'flow: permissions.contacts': 'the app asks only for photos and the camera',
  'flow: permissions.location': 'the app asks only for photos and the camera',
  'flow: permissions.microphone': 'the app asks only for photos and the camera',
  'flow: permissions.notifications': 'Maestro cannot set it on an iOS simulator: the flow answers',
}

type Schema = {
  properties?: Record<string, Schema>
  additionalProperties?: boolean | Schema
  items?: Schema
  oneOf?: Schema[]
  anyOf?: Schema[]
  const?: unknown
  enum?: unknown[]
}

/** Every key a file may have, as a path: `steps.do.tap`; `*` is a name the file chooses. */
function keysOf(schema: Schema, path = '', out = new Set<string>()): Set<string> {
  const under = (key: string) => (path ? `${path}.${key}` : key)
  for (const [key, child] of Object.entries(schema.properties ?? {})) {
    out.add(under(key))
    keysOf(child, under(key), out)
  }
  for (const child of [...(schema.oneOf ?? []), ...(schema.anyOf ?? [])]) {
    // An action written as a word alone (`back`).
    for (const word of [child.const, ...(child.enum ?? [])])
      if (path === 'steps.do' && typeof word === 'string') out.add(under(word))
    keysOf(child, path, out)
  }
  if (schema.items) keysOf(schema.items, path, out)
  if (typeof schema.additionalProperties === 'object')
    keysOf(schema.additionalProperties, under('*'), out)
  return out
}

/** The paths a file uses, of the ones its schema has. */
function used(data: unknown, keys: Set<string>, path = '', out = new Set<string>()): Set<string> {
  const known = (p: string) => keys.has(p) || [...keys].some((k) => k.startsWith(`${p}.`))
  if (Array.isArray(data)) for (const item of data) used(item, keys, path, out)
  else if (typeof data === 'string') {
    if (path === 'steps.do' && keys.has(`${path}.${data}`)) out.add(`${path}.${data}`)
  } else if (data !== null && typeof data === 'object')
    for (const [key, child] of Object.entries(data)) {
      const own = path ? `${path}.${key}` : key
      const at = known(own) ? own : `${path}.*`
      if (keys.has(at)) out.add(at)
      used(child, keys, at, out)
    }
  return out
}

const yaml = (folder: string) =>
  readdirSync(join(sample, folder), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.flow.yaml'))
    .map((f) => join(sample, folder, f))

function check(name: string, schema: object, files: string[]): void {
  const keys = keysOf(schema as Schema)
  const shown = new Set<string>()
  for (const file of files) used(parse(readFileSync(file, 'utf8')), keys, '', shown)
  // What an environment changes of a target shows that key of the target.
  for (const key of [...shown])
    if (key.startsWith('environments.*.targets.*.')) shown.add(key.slice('environments.*.'.length))
  // A selector's `id`, `text` and `contains`, and what an environment repeats of its targets, are no keys of their own.
  const wanted = [...keys].filter(
    (k) =>
      !k.startsWith('environments.*.targets.*.') &&
      !(/\.(id|text|contains)$/.test(k) && k !== 'steps.expect.text' && k !== 'steps.do.type.text'),
  )
  const left = Object.keys(notShown)
    .filter((k) => k.startsWith(`${name}: `))
    .map((k) => k.slice(name.length + 2))
  const isLeft = (key: string) => left.some((l) => key === l || key.startsWith(`${l}.`))
  assert.deepEqual(
    wanted.filter((k) => !shown.has(k) && !isLeft(k)),
    [],
    `keys of the ${name} schema that the sample does not show`,
  )
  assert.deepEqual(
    left.filter((k) => shown.has(k) || !keys.has(k)),
    [],
    `keys in \`notShown\` that the sample shows, or that the ${name} schema no longer has`,
  )
}

test('the sample flows use every key of the flow format', () => {
  check('flow', flowSchema, [...yaml('flows'), ...yaml('history')])
})

test('the sample config uses every key of the config format', () => {
  check('config', configSchema, [join(sample, 'flows.config.yaml')])
})
