/* ELK layered layout for the map. ELK runs in a Web Worker (elk-worker.min.js, served as a file by Vite).

   Three passes:
   1. One flat ELK graph with every screen and every transition (also the ones between systems) gives each screen a
      global step column ("partition"). This is what lines the bands up: a back-office screen lands in the column after
      the app step that leads to it.
   2. Each band (mobile app, back office, partner portal) is laid out on its own by ELK layered, with orthogonal edge
      routing and partitioning switched on, so its columns keep the global order.
   3. The bands' columns are slid along the main axis onto shared global columns. Inside a column we only translate,
      in the gaps we stretch, so ELK's orthogonal edge sections stay orthogonal and keep clear of the nodes.
   Links between bands are not routed by ELK: routeLink() draws them through the free gaps (between columns and
   between bands), so they never cross a screen. */
import ELK, { type ElkNode, type ElkExtendedEdge } from 'elkjs/lib/elk-api'
import elkWorkerUrl from 'elkjs/lib/elk-worker.min.js?url'
import type { Dir } from './state'

const elk = new ELK({
  workerUrl: elkWorkerUrl,
  workerFactory: (url) => new Worker(url ?? elkWorkerUrl),
})

export interface Pt {
  x: number
  y: number
}
export interface LNode {
  id: string
  w: number
  h: number
}
export interface LEdge {
  id: string
  source: string
  target: string
}
export interface LBand {
  id: string
  nodes: LNode[]
  edges: LEdge[]
}
export interface Box {
  x: number
  y: number
  w: number
  h: number
}
export interface LayoutOut {
  dir: Dir
  bands: Record<string, Box>
  nodes: Record<string, Box>
  edges: Record<string, Pt[]>
  /* main-axis extent of the column each node sits in, and its band */
  col: Record<string, { s: number; e: number }>
  bandOf: Record<string, string>
  W: number
  H: number
}

export const PAD = { top: 64, left: 34, bottom: 34, right: 34 }
export const BAND_GAP = 64
const COL_GAP = 40 /* extra free space between global columns: the channel for links between bands */

function spacing(dir: Dir) {
  return dir === 'RIGHT'
    ? { nodeNode: 48, between: 96, edgeNode: 24, edgeEdge: 14 }
    : { nodeNode: 64, between: 72, edgeNode: 24, edgeEdge: 14 }
}

/* group laid-out nodes into columns by overlapping main-axis intervals */
function columns(kids: ElkNode[], main: 'x' | 'y') {
  const sz = main === 'x' ? 'width' : 'height'
  const sorted = [...kids].sort((a, b) => (a[main] || 0) - (b[main] || 0))
  const cols: { s: number; e: number; ids: string[] }[] = []
  sorted.forEach((k) => {
    const s = k[main] || 0,
      e = s + (k[sz] || 0),
      c = cols[cols.length - 1]
    if (c && s < c.e - 0.5) {
      c.e = Math.max(c.e, e)
      c.ids.push(k.id)
    } else cols.push({ s, e, ids: [k.id] })
  })
  return cols
}

export interface LayoutIn {
  bands: LBand[]
  cross: LEdge[]
  /* top to bottom only: the screens before this one go to their own "start" block, so the map reads from here down */
  foldAt?: string
  extraBand?: { id: string; size: number }
}

export async function runLayout(inp: LayoutIn, dir: Dir): Promise<LayoutOut> {
  const main = dir === 'RIGHT' ? 'x' : 'y',
    cross = dir === 'RIGHT' ? 'y' : 'x'
  const sp = spacing(dir)
  const allNodes = inp.bands.flatMap((b) => b.nodes)
  const known = new Set(allNodes.map((n) => n.id))
  const allEdges = [...inp.bands.flatMap((b) => b.edges), ...inp.cross].filter(
    (e) => known.has(e.source) && known.has(e.target),
  )

  /* pass 1: global columns. Model order = depth-first order from the first screen, so only real loops (profile → home) are reversed */
  const succ = new Map<string, string[]>()
  allEdges.forEach((e) => {
    if (!succ.has(e.source)) succ.set(e.source, [])
    succ.get(e.source)!.push(e.target)
  })
  const seen = new Set<string>(),
    post: string[] = []
  const dfs = (v: string) => {
    seen.add(v)
    ;(succ.get(v) || []).forEach((w) => {
      if (!seen.has(w)) dfs(w)
    })
    post.push(v)
  }
  allNodes.forEach((n) => {
    if (!seen.has(n.id)) dfs(n.id)
  })
  const rank = new Map(post.reverse().map((id, i) => [id, i]))
  const byRank = [...allNodes].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!)
  const g = await elk.layout({
    id: 'global',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': dir,
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.layered.cycleBreaking.strategy': 'MODEL_ORDER',
      'elk.layered.layering.strategy': 'NETWORK_SIMPLEX',
      'elk.separateConnectedComponents': 'false',
      'elk.spacing.nodeNode': '20',
      'elk.layered.spacing.nodeNodeBetweenLayers': '40',
    },
    children: byRank.map((n) => ({ id: n.id, width: n.w, height: n.h })),
    edges: allEdges.map(
      (e) => ({ id: `g${e.id}`, sources: [e.source], targets: [e.target] }) as ElkExtendedEdge,
    ),
  })
  const part: Record<string, number> = {}
  columns(g.children || [], main).forEach((c, i) =>
    c.ids.forEach((id) => {
      part[id] = i
    }),
  )
  /* a screen nothing leads to (a sign-in page) sits right before the screen it leads to */
  const hasIn = new Set(allEdges.map((e) => e.target))
  allNodes.forEach((n) => {
    const s = (succ.get(n.id) || []).map((w) => part[w])
    if (!hasIn.has(n.id) && s.length) part[n.id] = Math.max(part[n.id], Math.min(...s) - 1)
  })

  /* top to bottom: fold the chain before `foldAt` into its own block */
  let bands = inp.bands.map((b) => ({ ...b, align: true }))
  if (dir === 'DOWN' && inp.foldAt && part[inp.foldAt] !== undefined) {
    const cut = part[inp.foldAt]
    const linked = new Set(allEdges.flatMap((e) => [e.source, e.target]))
    const foldBand = inp.bands.find((b) => b.nodes.some((n) => n.id === inp.foldAt))!
    const early = new Set(
      foldBand.nodes.filter((n) => part[n.id] < cut && linked.has(n.id)).map((n) => n.id),
    )
    if (early.size) {
      const start = { id: 'start', nodes: [] as LNode[], edges: [] as LEdge[], align: false }
      bands = bands.map((b) => {
        start.nodes.push(...b.nodes.filter((n) => early.has(n.id)))
        start.edges.push(...b.edges.filter((e) => early.has(e.source) && early.has(e.target)))
        return {
          ...b,
          nodes: b.nodes.filter((n) => !early.has(n.id)),
          edges: b.edges.filter((e) => !early.has(e.source) && !early.has(e.target)),
        }
      })
      bands.unshift(start)
      allNodes.forEach((n) => {
        if (!early.has(n.id)) part[n.id] -= cut
      })
    }
  }

  /* pass 2: each band on its own, columns kept in global order */
  const res: ElkNode[] = await Promise.all(
    bands.map((b) =>
      elk.layout({
        id: b.id,
        layoutOptions: {
          'elk.algorithm': 'layered',
          'elk.direction': dir,
          'elk.edgeRouting': 'ORTHOGONAL',
          'elk.padding': `[top=${PAD.top},left=${PAD.left},bottom=${PAD.bottom},right=${PAD.right}]`,
          'elk.spacing.nodeNode': String(sp.nodeNode),
          'elk.layered.spacing.nodeNodeBetweenLayers': String(sp.between),
          'elk.spacing.edgeNode': String(sp.edgeNode),
          'elk.spacing.edgeEdge': String(sp.edgeEdge),
          'elk.layered.spacing.edgeNodeBetweenLayers': String(sp.edgeNode),
          'elk.layered.spacing.edgeEdgeBetweenLayers': String(sp.edgeEdge),
          'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
          'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
          'elk.layered.cycleBreaking.strategy': 'MODEL_ORDER',
          'elk.layered.mergeEdges': 'false',
          'elk.partitioning.activate': b.align ? 'true' : 'false',
          'elk.separateConnectedComponents': 'false',
        },
        children: (b.align
          ? [...b.nodes].sort((x, y) => (part[x.id] ?? 0) - (part[y.id] ?? 0))
          : b.nodes
        ).map((n) => ({
          id: n.id,
          width: n.w,
          height: n.h,
          layoutOptions: (b.align
            ? { 'elk.partitioning.partition': String(part[n.id] ?? 0) }
            : {}) as Record<string, string>,
        })),
        edges: b.edges.map(
          (e) => ({ id: e.id, sources: [e.source], targets: [e.target] }) as ElkExtendedEdge,
        ),
      }),
    ),
  )

  /* pass 3: slide every band's columns onto shared global columns */
  type BCol = { s: number; e: number; p: number; ids: string[]; P?: number }
  const bcols: BCol[][] = res.map((r, i) =>
    columns(r.children || [], main).map((c) => ({
      ...c,
      p: bands[i].align ? Math.min(...c.ids.map((id) => part[id] ?? 0)) : -1,
    })),
  )
  const parts = [
    ...new Set(bcols.flatMap((cs, i) => (bands[i].align ? cs.map((c) => c.p) : []))),
  ].sort((a, b) => a - b)
  const need = bcols.map((cs) => (cs[0] ? cs[0].s : 0)),
    idx = bcols.map(() => 0)
  let globalEnd = -Infinity
  parts.forEach((p) => {
    let X = globalEnd + COL_GAP
    bcols.forEach((cs, b) => {
      if (bands[b].align && cs[idx[b]]?.p === p) X = Math.max(X, need[b])
    })
    bcols.forEach((cs, b) => {
      if (!bands[b].align) return
      let first = true
      while (cs[idx[b]]?.p === p) {
        const c = cs[idx[b]],
          nx = cs[idx[b] + 1]
        c.P = first ? X : need[b]
        first = false
        globalEnd = Math.max(globalEnd, c.P + (c.e - c.s))
        need[b] = c.P + (c.e - c.s) + (nx ? nx.s - c.e : 0)
        idx[b]++
      }
    })
  })
  const mapper = (cs: BCol[], align: boolean) => (v: number) => {
    if (!align || !cs.length) return v
    if (v <= cs[0].s) return v + (cs[0].P! - cs[0].s)
    for (let k = 0; k < cs.length; k++) {
      const c = cs[k],
        n = cs[k + 1]
      if (v <= c.e) return c.P! + (v - c.s)
      if (!n) return c.P! + (v - c.s)
      if (v < n.s) {
        const t = (v - c.e) / (n.s - c.e || 1)
        return c.P! + (c.e - c.s) + t * (n.P! - (c.P! + (c.e - c.s)))
      }
    }
    return v
  }

  const out: LayoutOut = { dir, bands: {}, nodes: {}, edges: {}, col: {}, bandOf: {}, W: 0, H: 0 }
  const mainLen = Math.max(
    ...res.map((r, i) =>
      mapper(bcols[i], bands[i].align)((main === 'x' ? r.width : r.height) || 0),
    ),
  )
  let cursor = 0
  res.forEach((r, i) => {
    const b = bands[i],
      m = mapper(bcols[i], b.align)
    const crossLen = (cross === 'y' ? r.height : r.width) || 0
    const box: Box =
      main === 'x'
        ? { x: 0, y: cursor, w: mainLen, h: crossLen }
        : { x: cursor, y: 0, w: crossLen, h: mainLen }
    out.bands[b.id] = box
    const P = (p: { x: number; y: number }): Pt =>
      main === 'x' ? { x: m(p.x), y: cursor + p.y } : { x: cursor + p.x, y: m(p.y) }
    ;(r.children || []).forEach((c) => {
      const tl = P({ x: c.x || 0, y: c.y || 0 })
      out.nodes[c.id] = { x: tl.x, y: tl.y, w: c.width || 0, h: c.height || 0 }
      out.bandOf[c.id] = b.id
    })
    bcols[i].forEach((c) => {
      const s = m(c.s),
        e = s + (c.e - c.s)
      c.ids.forEach((id) => {
        out.col[id] = { s, e }
      })
    })
    ;(r.edges || []).forEach((e) => {
      const sec = e.sections?.[0]
      if (!sec) return
      out.edges[e.id] = [sec.startPoint, ...(sec.bendPoints || []), sec.endPoint].map(P)
    })
    cursor += crossLen + BAND_GAP
  })
  if (inp.extraBand) {
    out.bands[inp.extraBand.id] =
      main === 'x'
        ? { x: 0, y: cursor, w: mainLen, h: inp.extraBand.size }
        : { x: cursor, y: 0, w: inp.extraBand.size, h: mainLen }
    cursor += inp.extraBand.size
  } else cursor -= BAND_GAP
  out.W = main === 'x' ? mainLen : cursor
  out.H = main === 'x' ? cursor : mainLen
  return out
}

/* A link between two screens that ELK did not route (between bands, or a merge/split pair).
   It leaves through the gap after the source's column, runs along the free strip between bands (or the band's top
   strip), and comes in through the gap before the target's column. Gaps between global columns are free in every
   band, so the link never crosses a screen. */
export function routeLink(L: LayoutOut, a: string, b: string): Pt[] | null {
  const A = L.nodes[a],
    B = L.nodes[b],
    ca = L.col[a],
    cb = L.col[b]
  if (!A || !B || !ca || !cb) return null
  const H = L.dir === 'RIGHT'
  /* normalised: m = main axis, c = cross axis */
  const n = (r: Box) =>
    H ? { m: r.x, c: r.y, mw: r.w, cw: r.h } : { m: r.y, c: r.x, mw: r.h, cw: r.w }
  const out = (m: number, c: number): Pt => (H ? { x: m, y: c } : { x: c, y: m })
  const nA = n(A),
    nB = n(B),
    bA = n(L.bands[L.bandOf[a]]),
    bB = n(L.bands[L.bandOf[b]])
  const aMid = nA.c + nA.cw / 2,
    bMid = nB.c + nB.cw / 2
  const sameBand = L.bandOf[a] === L.bandOf[b]
  /* same column: connect the facing sides across */
  if (sameBand && Math.abs(ca.s - cb.s) < 1) {
    const down = bMid > aMid
    const y1 = down ? nA.c + nA.cw : nA.c,
      y2 = down ? nB.c : nB.c + nB.cw,
      mid = (y1 + y2) / 2
    const xa = nA.m + nA.mw / 2,
      xb = nB.m + nB.mw / 2
    return [out(xa, y1), out(xa, mid), out(xb, mid), out(xb, y2)]
  }
  const start = out(nA.m + nA.mw, aMid),
    end = out(nB.m, bMid)
  const xa = ca.e + 18,
    xc = cb.s - 18
  /* next column over, nothing in between: one elbow in the shared gap */
  if (cb.s > ca.e && cb.s - ca.e < 260) {
    const xm = (ca.e + cb.s) / 2
    return [start, out(xm, aMid), out(xm, bMid), end]
  }
  /* otherwise: out through the gap after A, along a free strip, in through the gap before B */
  let lane: number
  if (sameBand)
    lane =
      bA.c +
      (H
        ? 44
        : PAD.left /
          2) /* the band's empty top strip (left to right) or left margin (top to bottom) */
  else lane = bB.c > bA.c ? bA.c + bA.cw + BAND_GAP / 2 : bA.c - BAND_GAP / 2
  return [start, out(xa, aMid), out(xa, lane), out(xc, lane), out(xc, bMid), end]
}

/* Merge funnel / split fork: the ghost sits above or below its parts, so join the facing sides with one short
   elbow in the gap between them. Falls back to routeLink when the two boxes overlap on the cross axis. */
export function forkLink(L: LayoutOut, a: string, b: string): Pt[] | null {
  const A = L.nodes[a],
    B = L.nodes[b]
  if (!A || !B) return null
  const H = L.dir === 'RIGHT'
  const n = (r: Box) =>
    H ? { m: r.x, c: r.y, mw: r.w, cw: r.h } : { m: r.y, c: r.x, mw: r.h, cw: r.w }
  const out = (m: number, c: number): Pt => (H ? { x: m, y: c } : { x: c, y: m })
  const nA = n(A),
    nB = n(B)
  const aBelow = nA.c >= nB.c + nB.cw,
    aAbove = nA.c + nA.cw <= nB.c
  if (!aBelow && !aAbove) return routeLink(L, a, b)
  const y1 = aBelow ? nA.c : nA.c + nA.cw,
    y2 = aBelow ? nB.c + nB.cw : nB.c,
    mid = (y1 + y2) / 2
  const xa = nA.m + nA.mw / 2,
    xb = nB.m + nB.mw / 2
  return [out(xa, y1), out(xa, mid), out(xb, mid), out(xb, y2)]
}

/* Orthogonal polyline with rounded corners. */
export function roundedPath(pts: Pt[], r = 10) {
  if (pts.length < 2) return ''
  let d = `M${pts[0].x} ${pts[0].y}`
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1],
      c = pts[i],
      n = pts[i + 1]
    const d1 = Math.hypot(c.x - p.x, c.y - p.y),
      d2 = Math.hypot(n.x - c.x, n.y - c.y)
    const rr = Math.min(r, d1 / 2, d2 / 2)
    const a = { x: c.x + ((p.x - c.x) * rr) / (d1 || 1), y: c.y + ((p.y - c.y) * rr) / (d1 || 1) }
    const b = { x: c.x + ((n.x - c.x) * rr) / (d2 || 1), y: c.y + ((n.y - c.y) * rr) / (d2 || 1) }
    d += ` L${a.x} ${a.y} Q${c.x} ${c.y} ${b.x} ${b.y}`
  }
  const l = pts[pts.length - 1]
  return `${d} L${l.x} ${l.y}`
}
