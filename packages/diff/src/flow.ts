// One flow's diff between two runs (spec 6.7): screens lined up by name, and in each gap a guess
// of what became of the screens that went away. Computed when asked; nothing is stored.

import { diffScreen, type Load, loadTree, type ScreenCapture, type ScreenDiff } from './screen.ts'
import { flatten, isPhone, lcs } from './tree.ts'

/** What became of a screen that is in only one of the runs. */
type Gap =
  | { kind: 'added'; b: ScreenCapture }
  | { kind: 'removed'; a: ScreenCapture }
  | { kind: 'renamed'; a: ScreenCapture; b: ScreenCapture; similarity: number }
  | { kind: 'possible-merge'; a: ScreenCapture[]; b: ScreenCapture; similarity: number }
  | { kind: 'possible-split'; a: ScreenCapture; b: ScreenCapture[]; similarity: number }

export type FlowItem =
  Gap | { kind: 'same' | 'changed'; a: ScreenCapture; b: ScreenCapture; diff: ScreenDiff }

/** The screens of two runs lined up; `paired`: in both, not compared. */
export type FlowMatch = Gap | { kind: 'paired'; a: ScreenCapture; b: ScreenCapture }

const key = (c: ScreenCapture) => `${c.target}/${c.screen}`

/** Consecutive captures of the same screen collapse to the last one, keeping every `replaces:` of the run. */
export function collapseRepeats(list: ScreenCapture[]): ScreenCapture[] {
  const out: ScreenCapture[] = []
  for (const c of list) {
    const last = out[out.length - 1]
    if (last && key(last) === key(c))
      out[out.length - 1] = { ...c, replaces: [...new Set([...last.replaces, ...c.replaces])] }
    else out.push(c)
  }
  return out
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()
const round = (n: number) => Math.round(n * 1000) / 1000

/**
 * `a` and `b`: each run's named, passed captures of one flow and profile, in order. Same-named
 * screens are lined up (longest common subsequence). In each gap, a `replaces:` in B pairs first;
 * then removed and added screens are compared by their distinctive texts. Reads the element trees
 * only, never a screenshot.
 */
export async function matchFlow(
  a: ScreenCapture[],
  b: ScreenCapture[],
  load: Load,
  opts: { threshold?: number } = {},
): Promise<FlowMatch[]> {
  const threshold = opts.threshold ?? 0.5
  const A = collapseRepeats(a)
  const B = collapseRepeats(b)

  // Texts per tree, loaded once per object.
  const cache = new Map<string, Promise<string[]>>()
  const textsOf = (c: ScreenCapture) => {
    let t = cache.get(c.tree)
    if (!t) {
      t = loadTree(load, c.tree).then((tree) => [
        ...new Set(
          flatten(tree, isPhone(c.platform)).flatMap((f) =>
            f.text === undefined ? [] : [norm(f.text)],
          ),
        ),
      ])
      cache.set(c.tree, t)
    }
    return t
  }
  const textsA = await Promise.all(A.map(textsOf))
  const textsB = await Promise.all(B.map(textsOf))

  // Chrome: texts on more than half the screens of the flow in either run ("Back", "Continue").
  const chrome = new Set<string>()
  for (const run of [textsA, textsB]) {
    const count = new Map<string, number>()
    for (const texts of run) for (const t of texts) count.set(t, (count.get(t) ?? 0) + 1)
    for (const [t, n] of count) if (n > run.length / 2) chrome.add(t)
  }
  const distinct = (texts: string[]) => texts.filter((t) => !chrome.has(t))
  /** The share of `from`'s distinctive texts found in `to`. */
  const similarity = (from: string[], to: string[]) => {
    const d = distinct(from)
    if (d.length === 0) return 0
    const set = new Set(to)
    const found = d.filter((t) => set.has(t) || (t.length >= 12 && to.some((s) => s.includes(t))))
    return round(found.length / d.length)
  }

  const pairs = lcs(A, B, (x, y) => key(x) === key(y))
  const usedA = new Set<number>(pairs.map((p) => p[0]))
  const usedB = new Set<number>(pairs.map((p) => p[1]))

  // Items found in a gap, placed by the B screen they lead to.
  const atB = new Map<number, Gap>()

  // `replaces:` wins over any guess, wherever the replaced screens are.
  for (let j = 0; j < B.length; j++) {
    const s = B[j] as ScreenCapture
    if (usedB.has(j) || s.replaces.length === 0) continue
    const named = (r: ScreenCapture) =>
      s.replaces.some((x) => x === key(r) || (x === r.screen && r.target === s.target))
    const rs = A.flatMap((r, i) => (!usedA.has(i) && named(r) ? [i] : []))
    if (rs.length === 0) continue
    for (const i of rs) usedA.add(i)
    usedB.add(j)
    const sims = rs.map((i) => similarity(textsA[i] as string[], textsB[j] as string[]))
    atB.set(
      j,
      rs.length === 1
        ? {
            kind: 'renamed',
            a: A[rs[0] as number] as ScreenCapture,
            b: s,
            similarity: sims[0] as number,
          }
        : {
            kind: 'possible-merge',
            a: rs.map((i) => A[i] as ScreenCapture),
            b: s,
            similarity: Math.min(...sims),
          },
    )
  }

  const items: FlowMatch[] = []
  const bounds: [number, number][] = [[-1, -1], ...pairs, [A.length, B.length]]
  for (let g = 0; g + 1 < bounds.length; g++) {
    const [loA, loB] = bounds[g] as [number, number]
    const [hiA, hiB] = bounds[g + 1] as [number, number]
    const R: number[] = []
    const S: number[] = []
    for (let i = loA + 1; i < hiA; i++) if (!usedA.has(i)) R.push(i)
    for (let j = loB + 1; j < hiB; j++) if (!usedB.has(j)) S.push(j)
    const simRS = (i: number, j: number) => similarity(textsA[i] as string[], textsB[j] as string[])
    const simSR = (j: number, i: number) => similarity(textsB[j] as string[], textsA[i] as string[])
    const takenR = new Set<number>()
    const takenS = new Set<number>()

    // Several removed screens whose distinctive texts reappear in one added screen.
    const merges = S.map((j) => ({ j, rs: R.filter((i) => simRS(i, j) >= threshold) }))
      .filter((m) => m.rs.length >= 2)
      .sort((x, y) => y.rs.length - x.rs.length)
    for (const m of merges) {
      const rs = m.rs.filter((i) => !takenR.has(i))
      if (rs.length < 2) continue
      for (const i of rs) takenR.add(i)
      takenS.add(m.j)
      atB.set(m.j, {
        kind: 'possible-merge',
        a: rs.map((i) => A[i] as ScreenCapture),
        b: B[m.j] as ScreenCapture,
        similarity: Math.min(...rs.map((i) => simRS(i, m.j))),
      })
    }
    // The reverse: one removed screen whose texts are spread over several added ones.
    for (const i of R) {
      if (takenR.has(i)) continue
      const ss = S.filter((j) => !takenS.has(j) && simSR(j, i) >= threshold)
      if (ss.length < 2) continue
      takenR.add(i)
      for (const j of ss) takenS.add(j)
      atB.set(ss[0] as number, {
        kind: 'possible-split',
        a: A[i] as ScreenCapture,
        b: ss.map((j) => B[j] as ScreenCapture),
        similarity: Math.min(...ss.map((j) => simSR(j, i))),
      })
    }
    // One for one: the most similar pairs first.
    const renames = R.flatMap((i) => S.map((j) => ({ i, j, s: simRS(i, j) })))
      .filter((p) => p.s >= threshold)
      .sort((x, y) => y.s - x.s)
    for (const p of renames) {
      if (takenR.has(p.i) || takenS.has(p.j)) continue
      takenR.add(p.i)
      takenS.add(p.j)
      atB.set(p.j, {
        kind: 'renamed',
        a: A[p.i] as ScreenCapture,
        b: B[p.j] as ScreenCapture,
        similarity: p.s,
      })
    }

    // The gap in order: what went away, then what B shows in its order.
    for (const i of R) if (!takenR.has(i)) items.push({ kind: 'removed', a: A[i] as ScreenCapture })
    for (let j = loB + 1; j < hiB; j++) {
      const found = atB.get(j)
      if (found) items.push(found)
      else if (!usedB.has(j) && !takenS.has(j))
        items.push({ kind: 'added', b: B[j] as ScreenCapture })
    }

    const pair = pairs[g]
    if (!pair) continue
    items.push({
      kind: 'paired',
      a: A[pair[0]] as ScreenCapture,
      b: B[pair[1]] as ScreenCapture,
    })
  }
  return items
}

/**
 * `matchFlow`, with every paired screen compared: `same` when its diff has no pixel region and no
 * tree change. Each pair is a full pixel diff; a caller that only wants what came, went or was
 * renamed uses `matchFlow`.
 */
export async function diffFlow(
  a: ScreenCapture[],
  b: ScreenCapture[],
  load: Load,
  opts: { threshold?: number } = {},
): Promise<FlowItem[]> {
  const items: FlowItem[] = []
  for (const it of await matchFlow(a, b, load, opts)) {
    if (it.kind !== 'paired') {
      items.push(it)
      continue
    }
    const diff = await diffScreen(it.a, it.b, load)
    const same =
      diff.tree.length === 0 &&
      !diff.pixels.sizeChanged &&
      diff.pixels.changed.length === 0 &&
      diff.pixels.moved.length === 0
    items.push({ kind: same ? 'same' : 'changed', a: it.a, b: it.b, diff })
  }
  return items
}
