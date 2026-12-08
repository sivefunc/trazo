import type { Flow, Platform, ResolvedStep, Step } from './types.ts'

export const allPlatforms: Platform[] = ['ios', 'android', 'web']

export class ResolveError extends Error {
  kind: 'cycle' | 'missing-flow' | 'missing-screen'
  /** For a cycle: the flows in it, first and last the same (`a → b → a`). */
  chain: string[]
  constructor(kind: ResolveError['kind'], message: string, chain: string[] = []) {
    super(message)
    this.name = 'ResolveError'
    this.kind = kind
    this.chain = chain
  }
}

interface Item {
  step: Step
  flow: string
  only?: Platform[]
}

/**
 * The steps that run for `flowName` on `platform`: the `from:` flow up to and including the
 * first step that ends on the named screen and runs on this platform, then this flow's steps
 * with every `use:` step replaced by that flow's steps, then without the steps whose `only:`
 * excludes the platform. A step inlined by `use:` keeps only the platforms both it and the
 * `use:` step allow.
 */
export function resolve(
  flowName: string,
  flows: Map<string, Flow>,
  platform: Platform,
): ResolvedStep[] {
  return expand(flowName, flows, [], platform)
    .filter((it) => runsOn(it, platform))
    .map((it, i) => {
      const r: ResolvedStep = { ...it.step, flow: it.flow, index: i + 1 }
      if (it.only !== undefined) r.only = it.only
      return r
    })
}

const runsOn = (it: Item, platform: Platform) => it.only === undefined || it.only.includes(platform)

function expand(
  name: string,
  flows: Map<string, Flow>,
  chain: string[],
  platform: Platform,
): Item[] {
  const seen = chain.indexOf(name)
  if (seen >= 0) {
    const cycle = [...chain.slice(seen), name]
    throw new ResolveError(
      'cycle',
      `The flows form a cycle through \`from:\` or \`use:\`: ${cycle.join(' → ')}.`,
      cycle,
    )
  }
  const flow = flows.get(name)
  if (!flow) throw new ResolveError('missing-flow', `There is no flow named \`${name}\`.`)
  const next = [...chain, name]
  const out: Item[] = []
  if (flow.from) {
    const { flow: fromFlow, screen } = flow.from
    const before = expand(fromFlow, flows, next, platform)
    // A step that does not run on this platform never reaches the screen here.
    const cut = before.findIndex((it) => it.step.screen === screen && runsOn(it, platform))
    if (cut < 0) {
      throw new ResolveError(
        'missing-screen',
        `The flow \`${fromFlow}\` never reaches the screen \`${screen}\` on ${platform}.`,
      )
    }
    out.push(...before.slice(0, cut + 1))
  }
  for (const step of flow.steps) {
    if (step.use === undefined) {
      out.push(
        step.only === undefined ? { step, flow: name } : { step, flow: name, only: step.only },
      )
      continue
    }
    for (const it of expand(step.use, flows, next, platform)) {
      const only = intersect(step.only, it.only)
      out.push(only === undefined ? { step: it.step, flow: it.flow } : { ...it, only })
    }
  }
  return out
}

function intersect(a: Platform[] | undefined, b: Platform[] | undefined): Platform[] | undefined {
  if (a === undefined) return b
  if (b === undefined) return a
  return a.filter((p) => b.includes(p))
}
