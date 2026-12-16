// Reads a YAML file, checks it against a JSON Schema, and maps every error back to the line
// and column of the node it is about. Shared by flow files and the config.

import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js'
import { type Document, isMap, isPair, isScalar, isSeq, LineCounter, parseDocument } from 'yaml'
import { configSchema, flowSchema } from './schema.ts'
import type { Diagnostic } from './types.ts'

export interface Pos {
  line: number
  col: number
}

export interface Checked {
  data?: unknown
  doc: Document
  lines: LineCounter
  diagnostics: Diagnostic[]
}

const ajv = new Ajv2020({
  allErrors: true,
  verbose: true,
  allowUnionTypes: true,
  strict: true,
  strictRequired: false,
})
const validators: Record<'flow' | 'config', ValidateFunction> = {
  flow: ajv.compile(flowSchema),
  config: ajv.compile(configSchema),
}

export function checkYaml(text: string, file: string, kind: 'flow' | 'config'): Checked {
  const lines = new LineCounter()
  const doc = parseDocument(text, { lineCounter: lines, prettyErrors: false })
  const diagnostics: Diagnostic[] = []
  for (const e of doc.errors) {
    const { line, col } = lines.linePos(e.pos[0])
    diagnostics.push({
      file,
      line,
      col,
      severity: 'error',
      code: 'yaml',
      message: sentence(e.message),
    })
  }
  if (diagnostics.length > 0) return { doc, lines, diagnostics }
  const data = doc.toJS()
  const validate = validators[kind]
  if (!validate(data)) {
    const root = kind === 'flow' ? 'the flow' : 'the config'
    for (const d of schemaDiagnostics(validate.errors ?? [], doc, lines, file, root)) {
      if (
        !diagnostics.some((x) => x.line === d.line && x.col === d.col && x.message === d.message)
      ) {
        diagnostics.push(d)
      }
    }
  }
  diagnostics.sort((a, b) => a.line - b.line || a.col - b.col)
  return { data, doc, lines, diagnostics }
}

/** Line and column of the node at `path`, or of its key when the value is missing. */
export function positionOf(doc: Document, lines: LineCounter, path: (string | number)[]): Pos {
  const found = locate(doc, path)
  const offset = found.node?.range?.[0] ?? found.key?.range?.[0] ?? 0
  return lines.linePos(offset)
}

type Ranged = { range?: [number, number, number] | null | undefined } | null | undefined

interface Located {
  node: Ranged
  key: Ranged
}

function locate(doc: Document, path: (string | number)[]): Located {
  let node: unknown = doc.contents
  let key: Ranged
  for (const seg of path) {
    if (isMap(node)) {
      const pair = node.items.find((p) => isScalar(p.key) && String(p.key.value) === String(seg))
      if (!pair) break
      key = isScalar(pair.key) ? pair.key : undefined
      node = pair.value
    } else if (isSeq(node)) {
      const item = node.items[Number(seg)]
      if (item === undefined) break
      key = undefined
      node = isPair(item) ? item.value : item
    } else break
  }
  return { node: node as Located['node'], key }
}

export function keyPosition(doc: Document, lines: LineCounter, path: string[], name: string): Pos {
  const found = locate(doc, path)
  const map = found.node
  if (isMap(map)) {
    const pair = map.items.find((p) => isScalar(p.key) && String(p.key.value) === name)
    if (pair && isScalar(pair.key) && pair.key.range) return lines.linePos(pair.key.range[0])
  }
  return positionOf(doc, lines, path)
}

function schemaDiagnostics(
  errors: ErrorObject[],
  doc: Document,
  lines: LineCounter,
  file: string,
  root: string,
): Diagnostic[] {
  // A failed `anyOf`/`oneOf` speaks for its branches; a `propertyNames` error for its inner
  // keyword; an `if` failure only says the `then` branch failed, which has its own errors.
  const covering = errors
    .filter((e) => e.keyword === 'anyOf' || e.keyword === 'oneOf' || e.keyword === 'propertyNames')
    .map((e) => `${e.schemaPath}/`)
  const kept = errors.filter(
    (e) => e.keyword !== 'if' && !covering.some((prefix) => e.schemaPath.startsWith(prefix)),
  )
  return kept.map((e) => {
    const path = e.instancePath
      .split('/')
      .slice(1)
      .map((s) => s.replaceAll('~1', '/').replaceAll('~0', '~'))
    const subject = describe(path, root)
    const params = e.params as Record<string, unknown>
    const description = (e.parentSchema as { description?: string } | undefined)?.description
    let pos = positionOf(doc, lines, path)
    let message: string
    switch (e.keyword) {
      case 'additionalProperties': {
        const name = String(params.additionalProperty)
        pos = keyPosition(doc, lines, path, name)
        message = `Unknown key \`${name}\` in ${describe(path, root)}`
        break
      }
      case 'required':
        message = `${subject} is missing \`${String(params.missingProperty)}\``
        break
      case 'propertyNames': {
        const name = String(params.propertyName)
        pos = keyPosition(doc, lines, path, name)
        const inner = (e.schema as { description?: string }).description
        message = `The key \`${name}\` in ${subject} is not allowed${inner ? `: ${inner}` : ''}`
        break
      }
      case 'enum':
        message = `${subject} must be one of ${(params.allowedValues as unknown[]).map((v) => `\`${String(v)}\``).join(', ')}`
        break
      case 'const':
        message = `${subject} must be \`${String(params.allowedValue)}\``
        break
      case 'type':
        message = description
          ? `${subject} is not valid: ${description}`
          : `${subject} must be ${typeWords(params.type)}`
        break
      case 'minLength':
      case 'minItems':
      case 'minProperties':
        message =
          description && params.limit !== 1
            ? `${subject} is not valid: ${description}`
            : `${subject} must not be empty`
        break
      case 'minimum':
        message = `${subject} must be at least ${String(params.limit)}`
        break
      case 'maximum':
        message = `${subject} must be at most ${String(params.limit)}`
        break
      case 'uniqueItems':
        message = `${subject} lists the same item twice`
        break
      default:
        message = `${subject} is not valid: ${description ?? e.message ?? 'see the schema'}`
    }
    return {
      file,
      line: pos.line,
      col: pos.col,
      severity: 'error',
      code: `schema-${e.keyword}`,
      message: sentence(message),
    }
  })
}

const listLabels: Record<string, string> = {
  steps: 'step',
  do: 'action',
  expect: 'expect',
  landmarks: 'landmark',
  mask: 'mask item',
  only: 'platform',
  replaces: 'replaced screen',
  servers: 'server',
  redact: 'redact rule',
}
const mapLabels: Record<string, string> = {
  targets: 'target',
  save: 'saved value',
  repos: 'repo',
  environments: 'environment',
  values: 'value',
}

/** "step 3, action 1, `type`, `into`" for /steps/2/do/0/type/into. */
function describe(path: string[], root: string): string {
  const parts: string[] = []
  for (let i = 0; i < path.length; i++) {
    const seg = path[i] as string
    const next = path[i + 1]
    const prev = path[i - 1]
    if (prev !== undefined && listLabels[prev] && /^\d+$/.test(seg)) {
      parts.push(`${listLabels[prev]} ${Number(seg) + 1}`)
    } else if (prev !== undefined && mapLabels[prev]) {
      parts.push(`${mapLabels[prev]} \`${seg}\``)
    } else if ((listLabels[seg] || mapLabels[seg]) && next !== undefined) {
      // named by the next part
    } else if (/^\d+$/.test(seg)) {
      parts.push(`item ${Number(seg) + 1}`)
    } else {
      parts.push(`\`${seg}\``)
    }
  }
  return parts.length === 0 ? root : parts.join(', ')
}

function typeWords(type: unknown): string {
  const words: Record<string, string> = {
    string: 'text',
    object: 'a map of keys',
    array: 'a list',
    integer: 'a whole number',
    number: 'a number',
    boolean: 'true or false',
    null: 'empty',
  }
  const types = Array.isArray(type) ? type : [type]
  return types.map((t) => words[String(t)] ?? String(t)).join(' or ')
}

export function sentence(text: string): string {
  const t = text.trim().replace(/[.:]$/, '')
  return `${t.charAt(0).toUpperCase()}${t.slice(1)}.`
}
