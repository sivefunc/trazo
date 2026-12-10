import type { Flow, Platform, ResolvedStep, SpeedProfile, Step } from './types.ts'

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
 * Which flow a whole `use:` runs, for one run on one platform (speed spec 3.2): the flow, or the
 * flow whose `shortcut:` names it. `never` keeps the flow; `always` takes the shortcut; `once`
 * runs the flow in full the first time the run meets it and takes the shortcut after. A
 * shortcut with no steps on the platform is never taken. What it decided is kept in `notes`,
 * for the run log.
 */
export class Shortcuts {
  /** The run log's lines, in order; the runner takes them after each flow is resolved. */
  notes: string[] = []
  private mode: SpeedProfile['shortcuts']
  private flows: Map<string, Flow>
  private platform: Platform
  private of = new Map<string, string>() // flow -> the flow that is its shortcut
  private full = new Set<string>() // flows a `use:` already ran in full in this run (`once`)
  private told = new Set<string>() // shortcuts named once as having no steps on the platform

  constructor(flows: Map<string, Flow>, platform: Platform, mode: SpeedProfile['shortcuts']) {
    this.flows = flows
    this.platform = platform
    this.mode = mode
    for (const f of flows.values())
      if (f.shortcut !== undefined && !this.of.has(f.shortcut)) this.of.set(f.shortcut, f.name)
  }

  /**
   * The flow to run for a whole `use: name` that runs on the platform. `never`: the step says
   * `shortcuts: never`, so it runs in full; under `once` it is the full run, and later uses take
   * the shortcut.
   */
  pick(name: string, never = false): string {
    const shortcut = this.of.get(name)
    if (this.mode === 'never' || shortcut === undefined) return name
    if (never) {
      this.full.add(name)
      this.notes.push(`use: ${name} in full (its step says shortcuts: never)`)
      return name
    }
    const count = (flow: string) => resolve(flow, this.flows, this.platform).length
    const steps = count(shortcut)
    if (steps === 0) {
      if (!this.told.has(shortcut)) {
        this.told.add(shortcut)
        this.notes.push(
          `use: ${name} in full: its shortcut ${shortcut} has no steps on ${this.platform}`,
        )
      }
      return name
    }
    if (this.mode === 'once' && !this.full.has(name)) {
      this.full.add(name)
      this.notes.push(`use: ${name} in full (the first in this run; later ones take ${shortcut})`)
      return name
    }
    this.notes.push(
      `use: ${name} through the shortcut ${shortcut} (${steps} step${steps === 1 ? '' : 's'} instead of ${count(name)})`,
    )
    return shortcut
  }

  /** The notes since the last call. */
  take(): string[] {
    return this.notes.splice(0)
  }
}

/**
 * The steps that run for `flowName` on `platform`: the `from:` flow up to and including the
 * first step that ends on the named screen and runs on this platform, then this flow's steps
 * with every `use:` step replaced by that flow's steps, then without the steps whose `only:`
 * excludes the platform. A step inlined by `use:` keeps only the platforms both it and the
 * `use:` step allow. With `shortcuts`, a `use:` included whole, in this flow or in what it pulls
 * in, can run its flow's shortcut instead; one the `from:` screen is inside runs its own steps. A
 * `from:` screen on the used flow's last step on the platform leaves the `use:` whole.
 */
export function resolve(
  flowName: string,
  flows: Map<string, Flow>,
  platform: Platform,
  shortcuts?: Shortcuts,
): ResolvedStep[] {
  return expand(flowName, { flows, platform, shortcuts }, [])
    .items.filter((it) => runsOn(it, platform))
    .map((it, i) => {
      const r: ResolvedStep = { ...it.step, flow: it.flow, index: i + 1 }
      if (it.only !== undefined) r.only = it.only
      return r
    })
}

const runsOn = (it: Item, platform: Platform) => it.only === undefined || it.only.includes(platform)
const count = (items: Item[], platform: Platform) =>
  items.filter((it) => runsOn(it, platform)).length

interface Ctx {
  flows: Map<string, Flow>
  platform: Platform
  shortcuts?: Shortcuts | undefined
}

/**
 * A flow's items. With `until`, they stop at the first step that ends on that screen and runs on
 * the platform (`reached`). `outer` is the `only:` of the `use:` steps around it.
 */
function expand(
  name: string,
  ctx: Ctx,
  chain: string[],
  until?: string,
  outer?: Platform[],
): { items: Item[]; reached: boolean } {
  const seen = chain.indexOf(name)
  if (seen >= 0) {
    const cycle = [...chain.slice(seen), name]
    throw new ResolveError(
      'cycle',
      `The flows form a cycle through \`from:\` or \`use:\`: ${cycle.join(' → ')}.`,
      cycle,
    )
  }
  const flow = ctx.flows.get(name)
  if (!flow) throw new ResolveError('missing-flow', `There is no flow named \`${name}\`.`)
  const next = [...chain, name]
  // Without shortcuts, what runs is what the flows say: one pass is enough.
  const plain: Ctx = { flows: ctx.flows, platform: ctx.platform }
  const reaches = (items: Item[]) =>
    until !== undefined && items.some((it) => it.step.screen === until && runsOn(it, ctx.platform))
  const within = (items: Item[]): Item[] =>
    items.map((it) => {
      const only = intersect(outer, it.only)
      return only === undefined ? { step: it.step, flow: it.flow } : { ...it, only }
    })
  const out: Item[] = []
  if (flow.from) {
    const { flow: fromFlow, screen } = flow.from
    // The `from:` cut looks at the steps' own `only:`, not at the `use:` around this flow. A step
    // that does not run on this platform never reaches the screen here.
    const before = expand(fromFlow, plain, next, screen)
    if (!before.reached)
      throw new ResolveError(
        'missing-screen',
        `The flow \`${fromFlow}\` never reaches the screen \`${screen}\` on ${ctx.platform}.`,
      )
    // The screen asked for is inside the `from:` part: that flow up to it.
    if (reaches(within(before.items))) return expand(fromFlow, ctx, next, until, outer)
    out.push(...within(ctx.shortcuts ? expand(fromFlow, ctx, next, screen).items : before.items))
  }
  for (const step of flow.steps) {
    const only = intersect(outer, step.only)
    if (step.use === undefined) {
      out.push(only === undefined ? { step, flow: name } : { step, flow: name, only })
      if (reaches(out.slice(-1))) return { items: out, reached: true }
      continue
    }
    let used = expand(step.use, plain, next, until, only)
    const reached = used.reached
    if (reached) {
      // A cut on the used flow's last step on the platform leaves the `use:` whole: it is a use
      // like any other. A cut before it is inside the used flow: its own steps up to it, never
      // its shortcut.
      const whole = ctx.shortcuts && expand(step.use, plain, next, undefined, only)
      if (!whole || count(used.items, ctx.platform) < count(whole.items, ctx.platform)) {
        out.push(...(ctx.shortcuts ? expand(step.use, ctx, next, until, only) : used).items)
        return { items: out, reached: true }
      }
      used = whole
    }
    // Included whole: a shortcut can stand in for it, where it runs at all.
    const runs = used.items.some((it) => runsOn(it, ctx.platform))
    // `shortcuts: never` holds in the flow that is run (`chain` is empty only there): a flow that pulls this one in
    // through `from:` or `use:` wants to get past the sign-in, not to test it, and takes the profile's choice.
    const never = step.shortcuts === 'never' && chain.length === 0
    const pick = runs && ctx.shortcuts ? ctx.shortcuts.pick(step.use, never) : step.use
    out.push(
      ...(pick === step.use && !ctx.shortcuts
        ? used.items
        : expand(pick, ctx, next, undefined, only).items),
    )
    // The shortcut ends on the same screen as the flow it stands in for (validate checks it).
    if (reached) return { items: out, reached: true }
  }
  return { items: out, reached: false }
}

function intersect(a: Platform[] | undefined, b: Platform[] | undefined): Platform[] | undefined {
  if (a === undefined) return b
  if (b === undefined) return a
  return a.filter((p) => b.includes(p))
}
