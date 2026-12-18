import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { checkYaml, type Pos, positionOf } from './check.ts'
import type { Config, Diagnostic, Flow, FlowPermissions, Step } from './types.ts'

// Where `name:` and `from:` sit in each parsed flow, for diagnostics that are not about a step.
interface Positions {
  name: Pos
  from?: Pos
  shortcut?: Pos
  needs?: Pos[]
  environments?: Pos[]
  permissions?: Pos
  fontScale?: Pos
}
const positions = new WeakMap<Flow, Positions>()

export function flowPositions(flow: Flow): Positions {
  return positions.get(flow) ?? { name: { line: 1, col: 1 } }
}

// Where each key inside a step sits, by the step's `at` (kept by reference when steps are copied
// in `resolve`), so a diagnostic points at the key at fault, not the step's first line.
const stepKeys = new WeakMap<Step['at'], (path: (string | number)[]) => Pos>()

/** The position of `path` inside the step (`['do', 0, 'upload', 'file']`), or the step's own. */
export function keyAt(at: Step['at'], path: (string | number)[]): Step['at'] {
  const pos = stepKeys.get(at)?.(path)
  return pos ? { file: at.file, line: pos.line, col: pos.col } : at
}

interface RawFlow {
  name: string
  title: string
  description?: string
  from?: string
  shortcut?: string
  needs?: string[]
  environments?: string[]
  permissions?: FlowPermissions
  fontScale?: number
  after?: 'relaunch'
  steps: Omit<Step, 'at'>[]
}

/** Parses one `.flow.yaml` file. The category is its folder relative to `flowsDir`. */
export function parseFlow(
  file: string,
  flowsDir: string,
): { flow?: Flow; diagnostics: Diagnostic[] } {
  let bytes: Buffer
  try {
    bytes = readFileSync(file)
  } catch {
    return { diagnostics: [error(file, 'read', 'The flow file cannot be read.')] }
  }
  const { data, doc, lines, diagnostics } = checkYaml(bytes.toString('utf8'), file, 'flow')
  if (diagnostics.length > 0) return { diagnostics }
  const raw = data as RawFlow

  const steps = raw.steps.map((s, i) => {
    const { line, col } = positionOf(doc, lines, ['steps', i])
    const at = { file, line, col }
    stepKeys.set(at, (path) => positionOf(doc, lines, ['steps', i, ...path]))
    return { ...s, at } as Step
  })
  const folder = relative(flowsDir, dirname(file))
  const flow: Flow = {
    name: raw.name,
    title: raw.title,
    category: folder.startsWith('..') ? '' : folder.split(sep).join('/'),
    steps,
    file,
    hash: createHash('sha256').update(bytes).digest('hex'),
  }
  if (raw.description !== undefined) flow.description = raw.description
  const pos: Positions = { name: positionOf(doc, lines, ['name']) }
  if (raw.shortcut !== undefined) {
    flow.shortcut = raw.shortcut
    pos.shortcut = positionOf(doc, lines, ['shortcut'])
  }
  if (raw.needs !== undefined) {
    flow.needs = raw.needs
    pos.needs = raw.needs.map((_, i) => positionOf(doc, lines, ['needs', i]))
  }
  if (raw.environments !== undefined) {
    flow.environments = raw.environments
    pos.environments = raw.environments.map((_, i) => positionOf(doc, lines, ['environments', i]))
  }
  if (raw.permissions !== undefined) {
    flow.permissions = raw.permissions
    pos.permissions = positionOf(doc, lines, ['permissions'])
  }
  if (raw.after !== undefined) flow.after = raw.after
  if (raw.fontScale !== undefined) {
    flow.fontScale = raw.fontScale
    pos.fontScale = positionOf(doc, lines, ['fontScale'])
  }
  if (raw.from !== undefined) {
    const at = raw.from.lastIndexOf('@')
    flow.from = { flow: raw.from.slice(0, at), screen: raw.from.slice(at + 1) }
    pos.from = positionOf(doc, lines, ['from'])
  }
  positions.set(flow, pos)
  return { flow, diagnostics }
}

export interface LoadedFlows {
  flows: Map<string, Flow>
  diagnostics: Diagnostic[]
  /** Every flow file read, absolute paths. */
  files: string[]
  /** Names of flow files that did not parse (read from their raw `name:` when it is text). */
  broken: Set<string>
}

/** Every `*.flow.yaml` under the config's flows folder, by name. */
export function loadFlows(config: Config): LoadedFlows {
  // `config.flows` may be absolute (`--flows <dir>` on the command line).
  const dir = resolve(config.dir, config.flows)
  const flows = new Map<string, Flow>()
  const diagnostics: Diagnostic[] = []
  const broken = new Set<string>()
  if (!existsSync(dir)) {
    diagnostics.push(
      error(config.file, 'flows-folder', `The flows folder \`${config.flows}\` does not exist.`),
    )
    return { flows, diagnostics, files: [], broken }
  }
  const all = readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()
  // A YAML file that is not named `*.flow.yaml` is never read: say so, or a broken flow saved
  // under the wrong name passes validate silently.
  for (const f of all)
    if (/\.ya?ml$/.test(f) && !f.endsWith('.flow.yaml'))
      diagnostics.push({
        ...error(join(dir, f), 'not-a-flow-file', ''),
        severity: 'warning',
        message: 'This YAML file is not read as a flow: flow files end in `.flow.yaml`.',
      })
  const files = all.filter((f) => f.endsWith('.flow.yaml'))
  for (const f of files) {
    const parsed = parseFlow(join(dir, f), dir)
    diagnostics.push(...parsed.diagnostics)
    if (!parsed.flow) {
      try {
        const raw: unknown = parseYaml(readFileSync(join(dir, f), 'utf8'))
        const name = (raw as { name?: unknown } | null)?.name
        if (typeof name === 'string') broken.add(name)
      } catch {
        // not YAML at all: its own error is already reported
      }
      continue
    }
    const other = flows.get(parsed.flow.name)
    if (other) {
      // On both files: which of the two is the new one, the folder order cannot tell.
      for (const [flow, by] of [
        [parsed.flow, other],
        [other, parsed.flow],
      ] as const) {
        const { line, col } = flowPositions(flow).name
        diagnostics.push({
          file: flow.file,
          line,
          col,
          severity: 'error',
          code: 'duplicate-name',
          message: `The flow name \`${flow.name}\` is also used by ${relative(config.dir, by.file)}.`,
        })
      }
      continue
    }
    flows.set(parsed.flow.name, parsed.flow)
  }
  return { flows, diagnostics, files: files.map((f) => join(dir, f)), broken }
}

function error(file: string, code: string, message: string): Diagnostic {
  return { file, line: 1, col: 1, severity: 'error', code, message }
}
