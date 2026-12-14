// `trazo diff <runA> <runB> [--flow f] [--screen target/name] [--profile p]`: per flow and
// profile, the screens lined up (spec 6.7), and per changed screen its sentences, regions and the
// paths of both screenshots and the highlight image. Run B is the newer one.

import {
  collapseRepeats,
  diffFlow,
  type FlowItem,
  isBaseline,
  type ScreenCapture,
} from '@trazo/diff'
import type { StepRow, Store } from '@trazo/store'
import { loader, open, screenName, toCapture } from './context.ts'
import { EXIT, printJson, UsageError } from './output.ts'

export interface DiffArgs {
  runs: string[]
  flow?: string
  screen?: string
  profile?: string
  config?: string
  env?: string // `--env`: the environment whose store is read
  json: boolean
  cwd: string
}

const name = (c: ScreenCapture) => `${c.target}/${c.screen}`

function failedStep(steps: StepRow[]) {
  const s = steps.find((x) => x.result === 'failed')
  if (!s) return undefined
  return {
    index: s.index,
    target: s.target,
    ...(s.screen ? { screen: `${s.target}/${s.screen}` } : {}),
    error: s.error ?? '',
  }
}

/**
 * The first step index a flow run did not reach: none (Infinity) when it passed; its failed step
 * when it failed; after its last written step when it was cut off or is still running.
 */
export function reachedBefore(result: string | undefined, steps: StepRow[]): number {
  if (result === undefined || result === 'ok') return Number.POSITIVE_INFINITY
  const failed = steps.find((s) => s.result === 'failed')
  if (failed) return failed.index
  return Math.max(0, ...steps.map((s) => s.index)) + 1
}

/**
 * Splits each side's steps at the step the other side did not reach: what a
 * run that stopped early never got to is not removed or added, and is left out of the flow diff,
 * so the gap guesser cannot pair it either.
 */
export function splitReached(
  a: { result?: string; steps: StepRow[] },
  b: { result?: string; steps: StepRow[] },
) {
  const endA = reachedBefore(a.result, a.steps)
  const endB = reachedBefore(b.result, b.steps)
  return {
    a: a.steps.filter((s) => s.index < endB),
    b: b.steps.filter((s) => s.index < endA),
    notReachedInB: a.steps.filter((s) => s.index >= endB),
    notReachedInA: b.steps.filter((s) => s.index >= endA),
  }
}

type NotReached = { kind: 'not-reached'; by: 'a' | 'b'; c: ScreenCapture }

/**
 * One item as the output shows it. `statusOf`: what each capture shows (spec 6.5); an item names
 * it when it is not `ok`, and a `loading`, `error` or `not-found` capture is not diffed as a
 * design change: a changed pair with one is reported as `status`, what it is.
 */
async function item(
  it: FlowItem | NotReached,
  store: Store,
  statusOf: (c: ScreenCapture) => string,
) {
  const paths = (c: ScreenCapture) => ({
    image: store.imagePath(c.image),
    tree: store.path(c.tree, 'json'),
    masks: c.masks, // image pixels; the pixel diff ignores them
    ...(statusOf(c) === 'ok' ? {} : { status: statusOf(c) }),
  })
  if (it.kind === 'changed' && !(isBaseline(statusOf(it.a)) && isBaseline(statusOf(it.b))))
    return {
      kind: 'status' as const,
      screen: name(it.b),
      status: { a: statusOf(it.a), b: statusOf(it.b) },
      a: paths(it.a),
      b: paths(it.b),
    }
  switch (it.kind) {
    case 'not-reached':
      // `by`: the run that did not get this far; the capture is the other run's.
      return {
        kind: it.kind,
        screen: name(it.c),
        by: it.by,
        [it.by === 'b' ? 'a' : 'b']: paths(it.c),
      }
    case 'same':
      return { kind: it.kind, screen: name(it.b), a: paths(it.a), b: paths(it.b) }
    case 'changed': {
      const { pixels, tree, sentences } = it.diff
      return {
        kind: it.kind,
        screen: name(it.b),
        sentences,
        changed: pixels.changed,
        moved: pixels.moved,
        sizeChanged: pixels.sizeChanged,
        changedRatio: pixels.changedRatio,
        tree,
        a: paths(it.a),
        b: paths(it.b),
        highlight: store.imagePath(await store.putImage(pixels.highlight)),
      }
    }
    case 'added':
      return { kind: it.kind, screen: name(it.b), b: paths(it.b) }
    case 'removed':
      return { kind: it.kind, screen: name(it.a), a: paths(it.a) }
    case 'renamed':
      return {
        kind: it.kind,
        from: name(it.a),
        to: name(it.b),
        similarity: it.similarity,
        a: paths(it.a),
        b: paths(it.b),
      }
    case 'possible-merge':
      return {
        kind: it.kind,
        from: it.a.map(name),
        to: name(it.b),
        similarity: it.similarity,
        a: it.a.map(paths),
        b: paths(it.b),
      }
    case 'possible-split':
      return {
        kind: it.kind,
        from: name(it.a),
        to: it.b.map(name),
        similarity: it.similarity,
        a: paths(it.a),
        b: it.b.map(paths),
      }
  }
}

type Item = Awaited<ReturnType<typeof item>>

function touches(it: FlowItem | NotReached, screen: string): boolean {
  if (it.kind === 'not-reached') return name(it.c) === screen
  const all = [
    ...('a' in it ? (Array.isArray(it.a) ? it.a : [it.a]) : []),
    ...('b' in it ? (Array.isArray(it.b) ? it.b : [it.b]) : []),
  ]
  return all.some((c) => name(c) === screen)
}

function line(i: Item): string {
  switch (i.kind) {
    case 'same':
    case 'added':
    case 'removed':
      return `  ${i.kind} ${i.screen}`
    case 'not-reached':
      return `  not reached by ${i.by.toUpperCase()} ${i.screen}`
    case 'changed':
      return `  changed ${i.screen}: ${i.sentences.join('; ') || 'pixels only'} (highlight: ${i.highlight})`
    case 'status':
      return `  ${i.status.b} ${i.screen}: A shows ${i.status.a}, B shows ${i.status.b}; not compared as a design change`
    case 'renamed':
      return `  renamed ${i.from} → ${i.to} (similarity ${i.similarity})`
    case 'possible-merge':
      return `  possible merge ${i.from.join(', ')} → ${i.to} (similarity ${i.similarity})`
    case 'possible-split':
      return `  possible split ${i.from} → ${i.to.join(', ')} (similarity ${i.similarity})`
  }
}

export async function diffCommand(args: DiffArgs): Promise<number> {
  if (args.runs.length !== 2) throw new UsageError('Name two runs: `trazo diff <runA> <runB>`.')
  const [idA, idB] = args.runs as [string, string]
  const only = args.screen === undefined ? undefined : screenName(args.screen)
  const { store } = open(args.config, args.cwd, args.env)
  try {
    const runA = store.run(idA)
    const runB = store.run(idB)
    for (const [id, r] of [
      [idA, runA],
      [idB, runB],
    ] as const)
      if (!r) throw new UsageError(`There is no run \`${id}\`; \`trazo runs\` lists them.`)
    // Runs of two platforms share no screen profile: every screen would read removed and added.
    if (runA && runB && runA.platform !== runB.platform)
      throw new UsageError(
        `Run \`${idA}\` is ${runA.platform} and run \`${idB}\` is ${runB.platform}; diff compares two runs of one platform.`,
      )
    if (runA && runB && runA.started > runB.started)
      console.error(
        `Note: run A (\`${idA}\`) started after run B (\`${idB}\`); B is read as the newer run.`,
      )
    const stepsA = store.steps(idA)
    const stepsB = store.steps(idB)
    const flowsA = store.flowRuns(idA)
    const flowsB = store.flowRuns(idB)
    const names = [...new Set([...flowsA, ...flowsB].map((f) => f.flow))]
    if (args.flow !== undefined && !names.includes(args.flow))
      throw new UsageError(`Neither run ran the flow \`${args.flow}\`.`)
    // A typo in --screen or --profile is bad input, not "nothing changed".
    const captured = [...stepsA, ...stepsB].filter((s) => s.screen !== null)
    if (args.profile !== undefined && !captured.some((s) => s.profile === args.profile))
      throw new UsageError(`Neither run captured the profile \`${args.profile}\`.`)
    if (only && !captured.some((s) => s.target === only.target && s.screen === only.screen))
      throw new UsageError(
        `Neither run captured the screen \`${only.target}/${only.screen}\`; \`trazo screens\` lists them.`,
      )

    const load = loader(store)
    const statuses = new Map<ScreenCapture, string>()
    const flows = []
    for (const flow of names) {
      if (args.flow !== undefined && flow !== args.flow) continue
      const fa = flowsA.find((f) => f.flow === flow)
      const fb = flowsB.find((f) => f.flow === flow)
      const sa = stepsA.filter((s) => s.runFlow === flow)
      const sb = stepsB.filter((s) => s.runFlow === flow)
      const side = (f: typeof fa, steps: StepRow[]) =>
        f
          ? {
              result: f.result,
              ...(failedStep(steps) ? { failedStep: failedStep(steps) } : {}),
            }
          : null
      const profiles = [
        ...new Set([...sa, ...sb].flatMap((s) => (s.screen && s.profile ? [s.profile] : []))),
      ]
      for (const profile of profiles) {
        if (args.profile !== undefined && profile !== args.profile) continue
        const caps = (steps: StepRow[]) =>
          steps.flatMap((s) => {
            const c = s.profile === profile ? toCapture(s) : undefined
            if (c) statuses.set(c, s.status)
            return c ? [c] : []
          })
        // A flow that one run did not finish is compared only as far as it got.
        const cut =
          fa && fb
            ? splitReached({ result: fa.result, steps: sa }, { result: fb.result, steps: sb })
            : undefined
        let items: (FlowItem | NotReached)[] = await diffFlow(
          caps(cut?.a ?? sa),
          caps(cut?.b ?? sb),
          load,
        )
        if (cut)
          items.push(
            ...collapseRepeats(caps(cut.notReachedInB)).map((c) => ({
              kind: 'not-reached' as const,
              by: 'b' as const,
              c,
            })),
            ...collapseRepeats(caps(cut.notReachedInA)).map((c) => ({
              kind: 'not-reached' as const,
              by: 'a' as const,
              c,
            })),
          )
        if (only) items = items.filter((it) => touches(it, `${only.target}/${only.screen}`))
        if (only && items.length === 0) continue
        flows.push({
          flow,
          profile,
          a: side(fa, sa),
          b: side(fb, sb),
          items: await Promise.all(
            items.map((it) => item(it, store, (c) => statuses.get(c) ?? 'ok')),
          ),
        })
      }
    }

    // Exit 1 when the newer run failed a flow shown, or a bug label exists on this pair.
    const bug = flows.some((f) =>
      f.items.some((i) => {
        const screens = 'screen' in i ? [i.screen] : [i.to].flat()
        return screens.some((s) => {
          const { target, screen } = screenName(s)
          return store
            .labels(target, screen, f.profile)
            .some((l) => l.verdict === 'bug' && l.runA === idA && l.runB === idB)
        })
      }),
    )
    // A flow that did not finish (interrupted, or still running) did not pass either.
    const failed = flows.some((f) => f.b !== null && f.b.result !== 'ok')

    if (args.json) printJson({ ok: !failed && !bug, runs: { a: runA, b: runB }, flows })
    else {
      for (const f of flows) {
        const res = (s: typeof f.a) =>
          s === null
            ? 'not run'
            : `${s.result}${s.failedStep ? ` at step ${s.failedStep.index}${s.failedStep.screen ? ` ${s.failedStep.screen}` : ''}: ${s.failedStep.error}` : ''}`
        console.log(`flow ${f.flow} (${f.profile}): A ${res(f.a)}; B ${res(f.b)}`)
        for (const i of f.items) console.log(line(i))
      }
      if (flows.length === 0) console.log('Nothing to compare.')
    }
    return failed || bug ? EXIT.failed : EXIT.ok
  } finally {
    store.close()
  }
}
