import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { checkYaml, type Pos, positionOf } from './check.ts'
import type { Config, Diagnostic, Flow, Step } from './types.ts'

// Where `name:` and `from:` sit in each parsed flow, for diagnostics that are not about a step.
const positions = new WeakMap<Flow, { name: Pos; from?: Pos }>()

export function flowPositions(flow: Flow): { name: Pos; from?: Pos } {
  return positions.get(flow) ?? { name: { line: 1, col: 1 } }
}

interface RawFlow {
  name: string
  title: string
  description?: string
  from?: string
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
    return { ...s, at: { file, line, col } } as Step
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
  const pos: { name: Pos; from?: Pos } = { name: positionOf(doc, lines, ['name']) }
  if (raw.from !== undefined) {
    const at = raw.from.lastIndexOf('@')
    flow.from = { flow: raw.from.slice(0, at), screen: raw.from.slice(at + 1) }
    pos.from = positionOf(doc, lines, ['from'])
  }
  positions.set(flow, pos)
  return { flow, diagnostics }
}

/** Every `*.flow.yaml` under the config's flows folder, by name. */
export function loadFlows(config: Config): { flows: Map<string, Flow>; diagnostics: Diagnostic[] } {
  const dir = join(config.dir, config.flows)
  const flows = new Map<string, Flow>()
  const diagnostics: Diagnostic[] = []
  if (!existsSync(dir)) {
    diagnostics.push(
      error(
        config.file,
        'flows-folder',
        `The flows folder \`${config.flows}\` does not exist next to the config.`,
      ),
    )
    return { flows, diagnostics }
  }
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.flow.yaml'))
    .sort()
  for (const f of files) {
    const parsed = parseFlow(join(dir, f), dir)
    diagnostics.push(...parsed.diagnostics)
    if (!parsed.flow) continue
    const other = flows.get(parsed.flow.name)
    if (other) {
      const { line, col } = flowPositions(parsed.flow).name
      diagnostics.push({
        file: parsed.flow.file,
        line,
        col,
        severity: 'error',
        code: 'duplicate-name',
        message: `The flow name \`${parsed.flow.name}\` is already used by ${relative(config.dir, other.file)}.`,
      })
      continue
    }
    flows.set(parsed.flow.name, parsed.flow)
  }
  return { flows, diagnostics }
}

function error(file: string, code: string, message: string): Diagnostic {
  return { file, line: 1, col: 1, severity: 'error', code, message }
}
