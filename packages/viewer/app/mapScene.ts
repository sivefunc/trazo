/* The map as a "scene": positioned nodes (screens, flow heads) and routed edges.
   buildStrips: the picked flow (or each flow of a category) as one numbered strip across systems.
   buildWhole: every screen in one ELK map, in the order the flows visit them ("Whole map").
   Pure, so they can be checked in node. */
import {
  FLOWS,
  PROFILES,
  SC,
  SCREEN_NAMES,
  changesBetween,
  edgesAt,
  exists,
  flowSteps,
  hooksOf,
  isSite,
  profFor,
  sizeOf,
  unvisitedAt,
  type Change,
  type HookStep,
  type ProfKey,
  type Unvisited,
} from './data'
import {
  BAND_GAP,
  PAD,
  runLayout,
  routeLink,
  forkLink,
  type LayoutOut,
  type LEdge,
  type LNode,
  type Pt,
} from './layout'
import type { Dir } from './state'
import { sysLabel, type SysKey } from './ui'

/* ---------- classify every screen for a comparison ---------- */
export type Cls =
  'c-changed' | 'c-new' | 'c-gone' | 'c-merge' | 'c-mghost' | 'c-split' | 'c-sghost' | 'c-renamed'
export interface MState {
  cls?: Cls
  b?: string
  c?: Change
  ghost?: boolean
  hide?: boolean
}
export function mapStates(from: number, to: number, pk: ProfKey) {
  const st: Record<string, MState> = {}
  changesBetween(from, to, pk).forEach((c) => {
    if (c.kind === 'changed' && !st[c.screen]) st[c.screen] = { cls: 'c-changed', b: 'changed', c }
    if (c.kind === 'new') st[c.screen] = { cls: 'c-new', b: 'new', c }
    if (c.kind === 'gone') st[c.screen] = { cls: 'c-gone', b: 'gone', c, ghost: true }
    if (c.kind === 'merge') {
      st[c.screen] = { cls: 'c-merge', b: 'merged', c }
      c.sources!.forEach((x) => {
        st[x] = { cls: 'c-mghost', b: 'merged', c, ghost: true }
      })
    }
    if (c.kind === 'split') {
      c.parts!.forEach((x) => {
        st[x] = { cls: 'c-split', b: 'split', c }
      })
      st[c.source!] = { cls: 'c-sghost', b: 'split', c, ghost: true }
    }
    if (c.kind === 'renamed') {
      st[c.screen] = { cls: 'c-renamed', b: 'renamed', c }
      st[c.from!] = { hide: true, c }
    }
  })
  SCREEN_NAMES.forEach((n) => {
    if (st[n]) return
    // First captured after `from`: new on this profile, even if no flow pair said so.
    if (exists(n, to, pk) && !exists(n, from, pk)) st[n] = { cls: 'c-new', b: 'new' }
  })
  return st
}
/* One label per change: the merged screen, the split source (the ghost), and every single-screen change.
   The merged-away ghosts and the split parts get the halo, not a second label. */
export const hasLabel = (x?: MState) => !!x?.cls && x.cls !== 'c-mghost' && x.cls !== 'c-split'

/* ---------- node sizes ---------- */
export type Frame = 'phone' | 'web'
/* a browser window for the sites and for the app on a desktop browser, a phone for the app everywhere else */
export const frameOf = (n: string, pk: ProfKey): Frame =>
  isSite(n) || PROFILES[profFor(n, pk)]?.icon === 'desk' ? 'web' : 'phone'
export const FRAME: Record<Frame, { dw: number; dh: number }> = {
  phone: { dw: 10, dh: 10 },
  web: { dw: 2, dh: 20 },
}
/* caption under the frame (system icon + name), and the room above it for the change label */
export const CAP_H = 30,
  BADGE_PAD = 92,
  BADGE_MAX = 1.5
/* Thumbnail widths, heights from the screenshots. Sites are drawn wider so their text reads like
   the phone screens. */
function thumbSize(n: string, pk: ProfKey) {
  const [w, h] = sizeOf(n, pk)
  const tw = isSite(n) ? 400 : w > h ? 300 : 114
  return { w: tw, h: Math.round((tw * h) / w) }
}
export interface Dims {
  tw: number
  th: number
  pad: number
  frame: Frame
  w: number
  h: number
  fc: number /* frame centre, from the top of the box */
}
export function dims(
  n: string,
  pk: ProfKey,
  cmp: boolean,
  x: MState | undefined,
  ghost: boolean,
): Dims {
  const z0 = thumbSize(n, pk),
    f = cmp && x?.cls ? (ghost ? 0.85 : 1.18) : 1,
    frame = frameOf(n, pk),
    F = FRAME[frame]
  const tw = Math.round(z0.w * f),
    th = Math.round(z0.h * f),
    pad = cmp && hasLabel(x) ? BADGE_PAD : 0
  return { tw, th, pad, frame, w: tw + F.dw, h: pad + th + F.dh + CAP_H, fc: pad + (th + F.dh) / 2 }
}

/* ---------- API test hooks on the step that calls them ---------- */
export interface Mark {
  kind: 'hook' | 'sys'
  sys: SysKey
  title: string
  hook?: HookStep & { flow: string } // a backend step's marker: the step, for its card
}
/** A backend step's one-line hover text: its number, then what it is for, else what it asked. */
export function hookTitle(s: HookStep, flowTitle: string): string {
  const what = s.note ?? s.request ?? s.target
  const how = s.result === 'ok' ? '' : ` · ${s.result}`
  return `Step ${s.step} · ${what}${how} · in “${flowTitle}”`
}
/* A backend step between two screens of a flow → a small marker on the arrow between them. Every flow's
   markers are kept: the whole map shows the first few on a shared arrow, a flow's strip only its own. */
export const HOOKS_ON_SHARED_ARROW = 3
export function hooksAt(run: number, pk: ProfKey) {
  const out = new Map<string, Mark[]>()
  for (const f of FLOWS)
    for (const [k, steps] of hooksOf(f.id, run, pk)) {
      const arr = out.get(k) ?? []
      for (const s of steps) {
        const title = hookTitle(s, f.title)
        if (!arr.some((m) => m.title === title))
          arr.push({ kind: 'hook', sys: s.target, title, hook: { ...s, flow: f.id } })
      }
      out.set(k, arr)
    }
  return out
}

/* ---------- what is on the map for one comparison ---------- */
export interface Model {
  from: number
  to: number
  pk: ProfKey
  cmp: boolean
  st: Record<string, MState>
  want: { n: string; ghost: boolean; s?: MState }[]
  sizes: Record<string, Dims>
  E: ReturnType<typeof edgesAt>
  EF: ReturnType<typeof edgesAt>
  ghosts: Set<string>
  hooks: Map<string, Mark[]>
  /* the app's listed routes that no step reached up to `to`: gray placeholders on the whole map */
  unvisited: Unvisited[]
}
export function mapModel(from: number, to: number, pk: ProfKey, cmp: boolean): Model {
  const st = cmp ? mapStates(from, to, pk) : {}
  const want: Model['want'] = []
  SCREEN_NAMES.forEach((n) => {
    const x = st[n]
    if (x?.hide) return
    // Every screen captured at or before `to` is shown with its latest capture; one that is gone
    // (or merged or split away) is a ghost when comparing.
    if (exists(n, to, pk)) want.push({ n, ghost: !!(cmp && x?.ghost), s: x })
  })
  const sizes: Record<string, Dims> = {}
  want.forEach((w) => {
    sizes[w.n] = dims(w.n, pk, cmp, w.s, w.ghost)
  })
  return {
    from,
    to,
    pk,
    cmp,
    st,
    want,
    sizes,
    E: edgesAt(to, pk),
    EF: edgesAt(from, pk),
    ghosts: new Set(want.filter((w) => w.ghost).map((w) => w.n)),
    hooks: hooksAt(to, pk),
    unvisited: unvisitedAt(to, pk),
  }
}

/* ---------- the scene ---------- */
export interface SNode {
  id: string
  kind: 'screen' | 'head' | 'route'
  x: number
  y: number
  w: number
  h: number
  n?: string
  ghost?: boolean
  d?: Dims
  cls?: Cls
  note?: string
  steps?: number[]
  strip?: number
  si?: number
  ord?: number /* position along the strip */
  head?: { flow: string; title: string; n: number }
  route?: Unvisited & { tw: number; th: number; frame: Frame }
}
export interface SEdge {
  id: string
  a: string
  b: string
  pts: Pt[]
  key?: string
  base: string
  marks?: Mark[]
}
export interface Scene {
  nodes: SNode[]
  edges: SEdge[]
}

/* the screen edges of the run, plus the old edges into and out of ghosts */
function screenEdges(m: Model, keep: (a: string, b: string) => boolean): LEdge[] {
  const present = new Set(m.want.map((w) => w.n))
  const out: LEdge[] = []
  m.E.forEach((e, k) => {
    if (present.has(e.a) && present.has(e.b) && keep(e.a, e.b))
      out.push({ id: k, source: e.a, target: e.b })
  })
  if (m.cmp)
    m.EF.forEach((e, k) => {
      if (m.E.has(k) || !(m.ghosts.has(e.a) || m.ghosts.has(e.b))) return
      if (present.has(e.a) && present.has(e.b) && keep(e.a, e.b))
        out.push({ id: `g:${k}`, source: e.a, target: e.b })
    })
  return out
}
function sceneFrom(m: Model, L: LayoutOut, edges: LEdge[]): Scene {
  const nodes: SNode[] = []
  Object.entries(L.nodes).forEach(([id, b]) => {
    const w = m.want.find((x) => x.n === id)!
    nodes.push({
      id,
      kind: 'screen',
      x: b.x,
      y: b.y,
      w: b.w,
      h: b.h,
      n: id,
      ghost: w.ghost,
      d: m.sizes[id],
    })
  })
  const E: SEdge[] = []
  edges.forEach((e) => {
    const pts = L.edges[e.id] || routeLink(L, e.source, e.target)
    if (!pts) return
    const ghost = e.id.startsWith('g:'),
      key = ghost ? e.id.slice(2) : e.id,
      base = ghost ? 'goneln' : ''
    E.push({
      id: e.id,
      a: e.source,
      b: e.target,
      pts,
      key,
      base,
      marks: base === 'goneln' ? undefined : m.hooks.get(key)?.slice(0, HOOKS_ON_SHARED_ARROW),
    })
  })
  /* merge funnel and split fork */
  if (m.cmp) {
    const pair = (a: string, b: string, id: string, base: string) => {
      if (!L.nodes[a] || !L.nodes[b]) return
      const p = forkLink(L, a, b)
      if (p) E.push({ id, a, b, pts: p, base })
    }
    Object.entries(m.st).forEach(([n, x]) => {
      if (x.cls === 'c-merge' && x.c)
        x.c.sources!.forEach((g) => pair(g, n, `m:${g}>${n}`, 'mergeln'))
      if (x.cls === 'c-sghost' && x.c)
        x.c.parts!.forEach((p) => pair(n, p, `s:${n}>${p}`, 'splitln'))
    })
  }
  return { nodes, edges: E }
}
const lnode = (m: Model, n: string): LNode => ({ id: n, w: m.sizes[n].w, h: m.sizes[n].h })

/* Whole map: every system mixed, in the order the flows visit the screens. Links between systems are ordinary edges. */
export async function buildWhole(m: Model, dir: Dir): Promise<Scene> {
  const edges = screenEdges(m, () => true)
  const L = await runLayout(
    {
      bands: [{ id: 'all', nodes: m.want.map((w) => lnode(m, w.n)), edges }],
      cross: [],
      foldAt: 'home',
    },
    dir,
  )
  const scene = sceneFrom(m, L, edges)
  placeUnvisited(m, L, scene)
  return scene
}

/* The routes no step reached, as gray placeholders in rows under the map, the size of the
   profile's screens. */
function placeUnvisited(m: Model, L: LayoutOut, scene: Scene) {
  if (!m.unvisited.length) return
  const [sw, sh] = PROFILES[m.pk]?.size ?? [390, 844]
  const frame: Frame = PROFILES[m.pk]?.icon === 'desk' ? 'web' : 'phone'
  const tw = sw > sh ? 300 : 114,
    th = Math.round((tw * sh) / sw),
    w = tw + FRAME[frame].dw,
    h = th + FRAME[frame].dh + CAP_H,
    gap = 40
  const width = Math.max(L.W - PAD.left - PAD.right, 6 * (w + gap))
  const perRow = Math.max(1, Math.floor((width + gap) / (w + gap)))
  const top = scene.nodes.length ? L.H + BAND_GAP : PAD.top
  m.unvisited.forEach((u, i) => {
    scene.nodes.push({
      id: u.id,
      kind: 'route',
      x: PAD.left + (i % perRow) * (w + gap),
      y: top + Math.floor(i / perRow) * (h + gap),
      w,
      h,
      route: { ...u, tw, th, frame },
    })
  })
}

/* ---------- the flow as one strip ---------- */
export type Col = {
  t: 'kept' | 'merge' | 'renamed' | 'split' | 'gone' | 'new'
  top: string[]
  bot: string[]
  c?: Change
}
/* line up a flow's screens in two runs: kept, merged, renamed, split, gone, new */
export function alignFlows(A: string[], B: string[], from: number, to: number, pk: ProfKey): Col[] {
  const mergeOf: Record<string, Change> = {},
    renameOf: Record<string, Change> = {},
    splitOf: Record<string, Change> = {}
  changesBetween(from, to, pk).forEach((c) => {
    if (c.kind === 'merge')
      c.sources!.forEach((x) => {
        mergeOf[x] = c
      })
    if (c.kind === 'renamed') renameOf[c.from!] = c
    if (c.kind === 'split') splitOf[c.source!] = c
  })
  const inA = new Set(A),
    inB = new Set(B),
    cols: Col[] = []
  let i = 0,
    j = 0
  while (i < A.length || j < B.length) {
    const x = A[i],
      y = B[j]
    if (x !== undefined && x === y) {
      cols.push({ t: 'kept', top: [x], bot: [y] })
      i++
      j++
      continue
    }
    if (x !== undefined && mergeOf[x] && mergeOf[x].screen === y) {
      const c = mergeOf[x],
        top: string[] = []
      while (i < A.length && mergeOf[A[i]] === c) top.push(A[i++])
      cols.push({ t: 'merge', top, bot: [y], c })
      j++
      continue
    }
    if (x !== undefined && renameOf[x] && renameOf[x].screen === y) {
      cols.push({ t: 'renamed', top: [x], bot: [y], c: renameOf[x] })
      i++
      j++
      continue
    }
    if (x !== undefined && splitOf[x] && splitOf[x].parts!.includes(y)) {
      const c = splitOf[x],
        bot: string[] = []
      while (j < B.length && c.parts!.includes(B[j])) bot.push(B[j++])
      cols.push({ t: 'split', top: [x], bot, c })
      i++
      continue
    }
    if (x !== undefined && (!inB.has(x) || y === undefined)) {
      cols.push({ t: 'gone', top: [x], bot: [] })
      i++
      continue
    }
    if (y !== undefined) {
      cols.push({ t: inA.has(y) ? 'kept' : 'new', top: [], bot: [y] })
      j++
      continue
    }
    i++
  }
  return cols
}

const GAP = 64,
  GAP_MARK = 112,
  SIDE_GAP = 60,
  STRIP_GAP = 96,
  ROW_GAP = 80,
  TURN = 28,
  HEAD = { RIGHT: { w: 230, h: 70 }, DOWN: { w: 300, h: 56 } }

/* the canvas the map is fitted into, and how fitView fits it (MapView's FIT_PAD and maxZoom) */
export interface View {
  w: number
  h: number
}
export const FIT = { padX: 112, padY: 92, max: 0.9 }
export function fitScale(boxes: { x: number; y: number; w: number; h: number }[], v: View) {
  const x0 = Math.min(...boxes.map((b) => b.x)),
    x1 = Math.max(...boxes.map((b) => b.x + b.w))
  const y0 = Math.min(...boxes.map((b) => b.y)),
    y1 = Math.max(...boxes.map((b) => b.y + b.h))
  return Math.min(FIT.max, (v.w - FIT.padX) / (x1 - x0 || 1), (v.h - FIT.padY) / (y1 - y0 || 1))
}
/* a flow that one line shows at this scale or more stays one line */
const READABLE = 0.4

/* One strip per flow, steps numbered, across systems. A long strip wraps like a line of text (left to right: a new
   row below; top to bottom: a new column to the right), only between steps, so the flow's block takes the canvas's
   shape. With compare on, a screen that left the flow stays in line as a ghost, and merge sources / a split source sit
   beside their own row, joined by a fork. */
export function buildStrips(
  m: Model,
  dir: Dir,
  flowIds: string[],
  view: View = { w: 1080, h: 780 },
): Scene {
  const H = dir === 'RIGHT'
  const nodes: SNode[] = [],
    edges: SEdge[] = []
  /* main / cross axis helpers */
  const M = (b: { x: number; y: number }) => (H ? b.x : b.y),
    C = (b: { x: number; y: number }) => (H ? b.y : b.x)
  const ML = (d: { w: number; h: number }) => (H ? d.w : d.h),
    CL = (d: { w: number; h: number }) => (H ? d.h : d.w)
  const P = (mm: number, cc: number): Pt => (H ? { x: mm, y: cc } : { x: cc, y: mm })
  const XY = (mm: number, cc: number) => P(mm, cc) as { x: number; y: number }
  /* the map's size when the screen is on the map the same way, else its own (a ghost of a screen that only left this flow) */
  const dimFor = (n: string, ghost: boolean, cls?: Cls) => {
    const w = m.want.find((x) => x.n === n)
    if (w && w.ghost === ghost && !cls) return m.sizes[n]
    return dims(n, m.pk, m.cmp, cls ? { cls } : m.st[n], ghost)
  }
  const head = HEAD[dir]
  /* cross offset of the line through a box: frame centres in a row, box centres in a column */
  const lineOff = (d: { w: number; fc?: number }) => (H ? d.fc! : d.w / 2)
  let cross0 = 0
  flowIds.forEach((fid, fi) => {
    const B = flowSteps(fid, m.to, m.pk)
    type Item = { n: string; ghost: boolean; si?: number; cls?: Cls; note?: string }
    type Slot = { main: Item[]; side: Item[]; sideKind?: 'merge' | 'split' }
    let slots: Slot[]
    if (m.cmp) {
      const A = flowSteps(fid, m.from, m.pk).map((x) => x[0])
      let j = 0
      slots = alignFlows(
        A,
        B.map((x) => x[0]),
        m.from,
        m.to,
        m.pk,
      ).map((c) => {
        if (c.t === 'gone') {
          const n = c.top[0]
          /* gone from the app: its own state; still in the app but no longer on this flow's path: a plain ghost */
          return {
            main: [
              m.st[n]?.cls !== 'c-gone'
                ? { n, ghost: true, cls: 'c-gone' as Cls, note: 'left this flow' }
                : { n, ghost: true },
            ],
            side: [],
          }
        }
        if (c.t === 'split')
          return {
            main: c.bot.map((n) => ({ n, ghost: false, si: j++ })),
            side: [{ n: c.top[0], ghost: true }],
            sideKind: 'split',
          }
        if (c.t === 'merge')
          return {
            main: [{ n: c.bot[0], ghost: false, si: j++ }],
            side: c.top.map((n) => ({ n, ghost: true })),
            sideKind: 'merge',
          }
        return { main: [{ n: c.bot[0], ghost: false, si: j++ }], side: [] }
      })
    } else slots = B.map((x, i) => ({ main: [{ n: x[0], ghost: false, si: i }], side: [] }))

    /* every step in order, with its size and the arrow into it: a system icon when it changes system, the API hook when
       the step before calls one. None of this depends on where the strip wraps. */
    type Seq = Item & { d: Dims; gap: number; marks?: Mark[]; slot: number; ord: number }
    const seq: Seq[] = []
    slots.forEach((slot, sl) =>
      slot.main.forEach((it) => {
        const prev = seq[seq.length - 1],
          d = dimFor(it.n, it.ghost, it.cls)
        let marks: Mark[] | undefined
        if (prev && !prev.ghost && !it.ghost) {
          // only this flow's own backend steps: another flow on the same arrow is not this flow's story
          marks = (m.hooks.get(`${prev.n}>${it.n}`) || []).filter((k) => k.hook?.flow === fid)
          const ta = SC[prev.n]?.t ?? '',
            tb = SC[it.n]?.t ?? ''
          if (ta !== tb)
            marks.push({
              kind: 'sys',
              sys: tb as SysKey,
              title: `${sysLabel(ta as SysKey)} → ${sysLabel(tb as SysKey)}`,
            })
          if (!marks.length) marks = undefined
        }
        seq.push({
          ...it,
          d,
          gap: prev ? (marks ? GAP_MARK : GAP) : 0,
          marks,
          slot: sl,
          ord: seq.length,
        })
      }),
    )
    const title = FLOWS.find((f) => f.id === fid)?.title ?? fid

    /* lay the strip out with rows of at most `wrap` along the main axis */
    const place = (wrap: number) => {
      const N: SNode[] = [],
        E: SEdge[] = []
      /* the head leads a one-line strip; over a wrapped left-to-right strip it sits on top, so every row starts at the left */
      const top = H && wrap < Infinity,
        start = top ? 0 : ML(head) + 40
      /* rows of whole slots: a merge or split group is never cut */
      const rows: number[][] = []
      let row: number[] = [],
        cur = start
      slots.forEach((_, sl) => {
        const its = seq.filter((x) => x.slot === sl)
        const len = its.reduce((a, x, i) => a + ML(x.d) + (i ? x.gap : 0), 0),
          g = its[0].gap
        if (row.length && cur + g + len > start + wrap) {
          rows.push(row)
          row = []
          cur = start
        }
        cur += (row.length ? g : 0) + len
        row.push(sl)
      })
      rows.push(row)
      const id = (x: Seq) => `${fi}:${x.ord}`
      const box: Record<string, SNode> = {}
      const info: { line: number; lo: number; hi: number; end: number }[] = []
      let cc = cross0,
        k = seq.length
      const headAt = (mm: number, c: number) =>
        N.push({
          id: `${fi}:head`,
          kind: 'head',
          ...XY(mm, c),
          w: head.w,
          h: head.h,
          strip: fi,
          head: { flow: fid, title, n: B.length },
        })
      if (top) {
        headAt(0, cc)
        cc += CL(head) + 16
      }
      rows.forEach((rs, ri) => {
        const its = seq.filter((x) => rs.includes(x.slot)),
          side = ri === 0 && !top ? CL(head) / 2 : 0
        const before = Math.max(...its.map((x) => lineOff(x.d)), side)
        const after = Math.max(...its.map((x) => CL(x.d) - lineOff(x.d)), side)
        const line = cc + before,
          mainEnd = line + after
        if (ri === 0 && !top) headAt(0, line - CL(head) / 2)
        let mm = start
        its.forEach((x, i) => {
          if (i) mm += x.gap
          const b: SNode = {
            id: id(x),
            kind: 'screen',
            ...XY(mm, line - lineOff(x.d)),
            w: x.d.w,
            h: x.d.h,
            n: x.n,
            ghost: x.ghost,
            d: x.d,
            cls: x.cls,
            note: x.note,
            strip: fi,
            si: x.si,
            ord: x.ord,
            steps: x.si !== undefined ? [x.si + 1] : undefined,
          }
          N.push(b)
          box[b.id] = b
          mm += ML(x.d)
        })
        /* merge sources / split source beside their own row */
        let end = mainEnd
        const sideAt = mainEnd + SIDE_GAP,
          mid = mainEnd + SIDE_GAP / 2
        rs.forEach((sl) => {
          const slot = slots[sl]
          if (!slot.side.length) return
          const mains = seq.filter((x) => x.slot === sl).map((x) => box[id(x)])
          const centre =
            (Math.min(...mains.map(M)) + Math.max(...mains.map((n) => M(n) + ML(n)))) / 2
          const ds = slot.side.map((it) => dimFor(it.n, true))
          let g = centre - (ds.reduce((a, d) => a + ML(d), 0) + 24 * (ds.length - 1)) / 2
          slot.side.forEach((it, i) => {
            const d = ds[i],
              gid = `${fi}:g${k++}`
            N.push({
              id: gid,
              kind: 'screen',
              ...XY(g, sideAt),
              w: d.w,
              h: d.h,
              n: it.n,
              ghost: true,
              d,
              strip: fi,
              ord: mains[0].ord! + 0.5,
            })
            end = Math.max(end, sideAt + CL(d))
            const gm = g + ML(d) / 2
            mains.forEach((mn) => {
              const mc = M(mn) + ML(mn) / 2
              E.push({
                id: `${slot.sideKind === 'merge' ? 'm' : 's'}:${gid}>${mn.id}`,
                a: gid,
                b: mn.id,
                pts: [P(gm, sideAt), P(gm, mid), P(mc, mid), P(mc, C(mn) + CL(mn))],
                base: slot.sideKind === 'merge' ? 'mergeln' : 'splitln',
              })
            })
            g += ML(d) + 24
          })
        })
        const rowNodes = N.filter(
          (n) =>
            (n.kind === 'screen' &&
              rs.some((sl) => seq.some((x) => x.slot === sl && id(x) === n.id))) ||
            (n.id.startsWith(`${fi}:g`) && Math.abs(C(n) - sideAt) < 0.5),
        )
        info.push({
          line,
          lo: Math.min(...rowNodes.map(M)),
          hi: Math.max(...rowNodes.map((n) => M(n) + ML(n))),
          end,
        })
        cc = end + ROW_GAP
      })
      /* arrows: straight inside a row; from the end of a row out, into the gap between rows, back, and into the next row */
      const rowOf = (x: Seq) => rows.findIndex((r) => r.includes(x.slot))
      seq.forEach((x, i) => {
        if (!i) return
        const p = seq[i - 1],
          a = box[id(p)],
          b = box[id(x)],
          ra = rowOf(p),
          rb = rowOf(x)
        const base = p.ghost || x.ghost ? 'goneln' : 'strip'
        let pts: Pt[]
        if (ra === rb) pts = [P(M(a) + ML(a), info[ra].line), P(M(b), info[rb].line)]
        else {
          const out = Math.max(M(a) + ML(a), info[ra].hi) + TURN,
            back = Math.min(M(b), info[rb].lo) - TURN,
            gm = info[ra].end + ROW_GAP / 2
          pts = [
            P(M(a) + ML(a), info[ra].line),
            P(out, info[ra].line),
            P(out, gm),
            P(back, gm),
            P(back, info[rb].line),
            P(M(b), info[rb].line),
          ]
        }
        E.push({
          id: `${fi}:e${x.ord}`,
          a: a.id,
          b: b.id,
          pts,
          key: `${p.n}>${x.n}`,
          base,
          marks: x.marks,
        })
      })
      return { N, E, end: info[info.length - 1].end }
    }

    /* one line if it is readable; else the number of rows that fits the canvas at the largest scale */
    let best = place(Infinity),
      bs = fitScale(best.N, view)
    if (bs < READABLE) {
      /* try every row length that ends at a slot: 1, 2, 3 … slots in the first row */
      const tried = new Set<number>()
      let len = 0
      slots.forEach((_, sl) => {
        const its = seq.filter((x) => x.slot === sl)
        len += its.reduce((a, x, i) => a + ML(x.d) + (i || sl ? x.gap : 0), 0)
        const w = Math.ceil(len)
        if (tried.has(w) || sl === slots.length - 1) return
        tried.add(w)
        const p = place(w),
          sc = fitScale(p.N, view)
        if (sc > bs + 0.005) {
          best = p
          bs = sc
        }
      })
    }
    nodes.push(...best.N)
    edges.push(...best.E)
    cross0 = best.end + STRIP_GAP
  })
  return { nodes, edges }
}

/* point at a fraction of a polyline's length, for markers on an edge */
export function along(pts: Pt[], t: number): Pt {
  const seg = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y))
  let left = seg.reduce((a, b) => a + b, 0) * t
  for (let i = 0; i < seg.length; i++) {
    if (left <= seg[i] || i === seg.length - 1) {
      const f = seg[i] ? Math.min(1, left / seg[i]) : 0
      return {
        x: pts[i].x + (pts[i + 1].x - pts[i].x) * f,
        y: pts[i].y + (pts[i + 1].y - pts[i].y) * f,
      }
    }
    left -= seg[i]
  }
  return pts[0]
}
/* where the k markers of an edge go: around the middle of its longest straight run, 30 px apart */
export function markSpots(pts: Pt[], k: number): Pt[] {
  let best = 0,
    bl = -1
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y)
    if (l > bl) {
      bl = l
      best = i
    }
  }
  const a = pts[best],
    b = pts[best + 1],
    ux = (b.x - a.x) / (bl || 1),
    uy = (b.y - a.y) / (bl || 1)
  const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  return Array.from({ length: k }, (_, i) => {
    const o = (i - (k - 1) / 2) * 30
    return { x: c.x + ux * o, y: c.y + uy * o }
  })
}
