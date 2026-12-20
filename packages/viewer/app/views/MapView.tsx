import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type MouseEvent as RME,
} from 'react'
import {
  ReactFlow,
  ReactFlowProvider,
  MiniMap,
  Controls,
  Handle,
  Position,
  useReactFlow,
  useViewportStore,
  MarkerType,
  type Node,
  type Edge,
  type NodeProps,
  type EdgeProps,
  type Viewport,
} from '@xyflow/react'
import {
  Button,
  Card,
  Dropdown,
  Label,
  SearchField,
  Separator,
  Slider,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  type Selection,
} from '@heroui/react'
import {
  CATEGORIES,
  FLOWS,
  PROFILES,
  RUNS,
  SC,
  SCREEN_NAMES,
  ageAt,
  capAt,
  changeFor,
  clamp,
  exists,
  flowById,
  flowScreens,
  flowSteps,
  lastChangeRun,
  lastRunOf,
  platWord,
  sizeOf,
  type Category,
  type Change,
  type ProfKey,
} from '../data'
import { GhostW, ShotAt } from '../shots'
import { roundedPath } from '../layout'
import { useApp, type Dir } from '../state'
import {
  catLabel,
  CatIcon,
  Icons,
  KindBadge,
  LabelPill,
  MoreIcon,
  StatusBadge,
  sysLabel,
  SysGlyph,
  KindIcon,
  SysIcon,
  type SysKey,
} from '../ui'
import {
  BADGE_MAX,
  buildStrips,
  buildWhole,
  hasLabel,
  mapModel,
  markSpots,
  type Cls,
  type Frame,
  type Mark,
  type MState,
  type Scene,
  type View,
} from '../mapScene'

const KIND_COLOR: Record<string, string> = {
  'c-changed': 'var(--changed)',
  'c-new': 'var(--new)',
  'c-gone': 'var(--gone)',
  'c-mghost': 'var(--merge)',
  'c-sghost': 'var(--split)',
  'c-merge': 'var(--merge)',
  'c-split': 'var(--split)',
  'c-renamed': 'var(--renamed)',
}
/* how long a fit moves the view, in ms */
const FIT_MS = 550
/* fitView keeps clear of the zoom buttons (bottom left) and the minimap (bottom right) */
const FIT_PAD = { top: '28px', left: '56px', right: '56px', bottom: '64px' } as const
/* with nothing picked, the map shows the first flow of the first category */
const firstFlow = () => FLOWS.find((f) => f.cat === CATEGORIES[0])?.id ?? FLOWS[0]?.id ?? ''

/* ---------- node and edge components ---------- */
interface ScreenData extends Record<string, unknown> {
  n: string
  run: number
  pk: ProfKey
  tw: number
  w: number
  pad: number
  frame: Frame
  sys: SysKey
  hl?: string
  age?: number
  cls?: Cls
  chip?: { k: string; d: string; bug: boolean }
  steps?: number[]
  flipped: boolean
  from: number
  dim: boolean
  quiet: boolean
  status?: string
}
/* A thumbnail is THUMB_WIDTH px wide: once a screen is drawn wider than that on the display (zoomed in, or a
   wide site screen on a sharp display), it loads its full capture instead, and only that screen. */
const THUMB_WIDTH = 360
const ScreenNode = memo(function ScreenNode({ data: d }: NodeProps<Node<ScreenData>>) {
  const cls = ['node', d.cls || '', d.dim ? 'dim' : d.quiet ? 'quiet' : ''].join(' ')
  // a boolean, so the node renders again only when it crosses the line, not on every zoom step
  const sharp = useViewportStore(
    (s) => d.tw * s.transform[2] * (globalThis.devicePixelRatio || 1) > THUMB_WIDTH * 1.05,
  )
  return (
    <div className={cls} style={{ paddingTop: d.pad, width: d.w }} data-n={d.n}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <Handle type="source" position={Position.Right} isConnectable={false} />
      {d.chip && (
        <div className="bdgzone" style={{ height: d.pad }}>
          <span className="bdg" style={{ ['--bw' as string]: `${d.tw + 16}px` }}>
            <b>
              {d.chip.k}
              {d.chip.bug && <i className="bugdot">bug</i>}
            </b>
            {d.chip.d && <small>{d.chip.d}</small>}
          </span>
        </div>
      )}
      <div className={`fr fr-${d.frame}`}>
        {d.frame === 'web' && (
          <div className="frbar" aria-hidden="true">
            <i />
            <i />
            <i />
            <span />
          </div>
        )}
        <div className="frin">
          {d.steps && <span className="stepb">{d.steps.join(' · ')}</span>}
          {d.flipped && <span className="fliptag">BEFORE · RUN {d.from}</span>}
          <ShotAt name={d.n} run={d.run} pk={d.pk} width={d.tw} hl={d.hl} full={sharp} />
        </div>
      </div>
      <div className="cap">
        <SysIcon s={d.sys} size={12} />
        <span>{d.n}</span>
        {d.status && <StatusBadge status={d.status} />}
        {!!d.age && (
          <span
            className="age"
            title={`The latest capture at or before run ${d.run}; ${d.age} more run${d.age === 1 ? '' : 's'} of its platform came after it`}
          >
            {d.age} run{d.age === 1 ? '' : 's'} ago
          </span>
        )}
      </div>
    </div>
  )
})
interface HeadData extends Record<string, unknown> {
  flow: string
  title: string
  n: number
  multi: boolean
}
const HeadNode = memo(function HeadNode({ data: d }: NodeProps<Node<HeadData>>) {
  return (
    <div className={`headn${d.multi ? ' pick' : ''}`} title={d.flow}>
      <small>
        {d.n} steps{d.multi ? ' · click to pick' : ''}
      </small>
      <b>{d.title}</b>
    </div>
  )
})
interface RouteNodeData extends Record<string, unknown> {
  route: string
  tw: number
  th: number
  w: number
  frame: Frame
}
/* a route that may wrap after any `/` but the first, never inside a segment */
function breakAfterSlashes(route: string) {
  return route.split(/(?<=\/)/).flatMap((part, i) => (i > 1 ? [<wbr key={i} />, part] : [part]))
}
/* a listed route that no step reached: a gray placeholder with its route (spec 6.9, coverage) */
const RouteNode = memo(function RouteNode({ data: d }: NodeProps<Node<RouteNodeData>>) {
  return (
    <div className="node unv" style={{ width: d.w }} data-route={d.route}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <Handle type="source" position={Position.Right} isConnectable={false} />
      <div className={`fr fr-${d.frame}`}>
        <div className="frin">
          <div className="ghostbox mono" style={{ width: d.tw, height: d.th }}>
            {/* one grid item: the box is a grid, and each <wbr> would be an item of its own */}
            <span>{breakAfterSlashes(d.route)}</span>
          </div>
        </div>
      </div>
      <div className="cap">
        <span>Not visited</span>
      </div>
    </div>
  )
})
type EMark = Mark & { x: number; y: number }
/* A tap on a backend step's marker opens its card; the map gives the handler, the edges call it. */
const MarkTap = createContext<((k: EMark, e: RME) => void) | null>(null)
interface RouteData extends Record<string, unknown> {
  d: string
  cls: string
  flows?: string[]
  marks?: EMark[]
}
function RouteEdge({ data, markerEnd }: EdgeProps<Edge<RouteData>>) {
  const tap = useContext(MarkTap)
  if (!data) return null
  return (
    <>
      <path d={data.d} className={`redge ${data.cls}`} markerEnd={markerEnd} />
      <path
        d={data.d}
        fill="none"
        stroke="transparent"
        strokeWidth={14}
        className="react-flow__edge-interaction"
      />
      {data.marks?.map((k, i) => (
        <g key={i} transform={`translate(${k.x} ${k.y})`}>
          <g
            className={`emark k-${k.kind}`}
            onClick={(ev) => {
              // the marker's own card, not the arrow's «used by» note
              if (!k.hook || !tap) return
              ev.stopPropagation()
              tap(k, ev)
            }}
          >
            <title>{k.title}</title>
            <circle r={12} />
            <g transform="translate(-7.5 -7.5) scale(0.625)">
              <SysGlyph s={k.sys} />
            </g>
          </g>
        </g>
      ))}
    </>
  )
}
const nodeTypes = { screen: ScreenNode, head: HeadNode, route: RouteNode }
const edgeTypes = { route: RouteEdge }

type Fit =
  | 'first'
  | 'all'
  | { names: string[]; zoom?: [number, number] }
  | { ids: string[]; zoom?: [number, number] }
interface Anchor {
  id: string
  group: string[]
}

/* ---------- the view ---------- */
export function MapView() {
  return (
    <ReactFlowProvider>
      <MapInner />
    </ReactFlowProvider>
  )
}

function MapInner() {
  const app = useApp()
  const { s, set } = app
  const { from, to, prof: pk, compare: cmp, dir, flow, cat, search, flips, mapWhole: whole } = s
  const rf = useReactFlow()
  const q = search.trim().toLowerCase()

  /* s.ver: the model was fetched again after a person accepted or labeled */
  const model = useMemo(() => mapModel(from, to, pk, cmp), [from, to, pk, cmp, s.ver])
  const { st } = model

  /* the strips: the picked flow, each flow of the picked category, or the first flow */
  const cFlows = useMemo(
    () =>
      flow ? [flow] : cat ? FLOWS.filter((f) => f.cat === cat).map((f) => f.id) : [firstFlow()],
    [flow, cat],
  )
  const shownFlow = whole ? null : (flow ?? (cat ? null : firstFlow()))

  /* ---------- build the scene: strips are placed by hand, the whole map by ELK ---------- */
  /* long strips wrap to the canvas's shape: measure it, and wrap again when it is resized */
  const wrap = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<View | null>(null)
  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const read = () => {
      /* 40 px steps, so a scrollbar or a pixel of rounding does not lay the map out again */
      const w = Math.max(240, Math.round(el.clientWidth / 40) * 40),
        h = Math.max(240, Math.round(el.clientHeight / 40) * 40)
      setView((v) => (v && v.w === w && v.h === h ? v : { w, h }))
    }
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const buildKey = JSON.stringify([
    whole,
    from,
    to,
    pk,
    cmp,
    dir,
    whole ? '' : cFlows,
    whole ? '' : view,
  ])
  const [built, setBuilt] = useState<{ key: string; scene: Scene } | null>(null)
  useEffect(() => {
    if (!whole && !view) return
    let live = true
    const job = whole
      ? buildWhole(model, dir)
      : Promise.resolve(buildStrips(model, dir, cFlows, view!))
    job
      .then((scene) => {
        if (live) setBuilt({ key: buildKey, scene })
      })
      .catch((err) => {
        console.error('Map layout failed', err)
      })
    return () => {
      live = false
    }
  }, [buildKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const ready = built?.key === buildKey
  const scene = built?.scene ?? null
  const byId = useMemo(() => new Map((scene?.nodes || []).map((n) => [n.id, n])), [scene])
  const hasChanges = useMemo(() => Object.values(st).some((x) => x.cls), [st])

  const nodes = useMemo(() => {
    if (!scene) return [] as Node[]
    return scene.nodes.map((sn): Node => {
      const base = {
        id: sn.id,
        position: { x: sn.x, y: sn.y },
        draggable: false,
        selectable: false,
      }
      if (sn.kind === 'head')
        return {
          ...base,
          type: 'head',
          style: { width: sn.w, height: sn.h },
          data: { ...sn.head!, multi: cFlows.length > 1 } as HeadData,
        }
      if (sn.kind === 'route') {
        const r = sn.route!
        return {
          ...base,
          type: 'route',
          ariaLabel: `${r.route}: not visited by any flow up to run ${to}.`,
          data: { route: r.route, tw: r.tw, th: r.th, w: sn.w, frame: r.frame } as RouteNodeData,
        }
      }
      const n = sn.n!,
        ghost = !!sn.ghost,
        x = st[n],
        d = sn.d!
      const cls = cmp ? (sn.cls ?? x?.cls) : undefined
      const canFlip =
        !ghost && !!x && exists(n, from, pk) && (x.cls === 'c-changed' || x.cls === 'c-renamed')
      const flipped = canFlip && !!flips[n]
      /* a ghost and a flipped screen show the earlier run; a changed one its highlight image */
      const run = ghost || flipped ? from : to
      const hl =
        !ghost &&
        !flipped &&
        x?.c &&
        (x.cls === 'c-changed' || x.cls === 'c-renamed' || x.cls === 'c-merge')
          ? x.c.raw.highlight
          : undefined
      const age = ageAt(n, run, pk)
      const dim =
        !!q && !n.toLowerCase().includes(q) && !(SC[n]?.title ?? '').toLowerCase().includes(q)
      const chip = !cmp
        ? undefined
        : sn.note
          ? { k: sn.note, d: `run ${from}`, bug: false }
          : x && hasLabel(x)
            ? chipFor(n, x, from, to, pk)
            : undefined
      return {
        ...base,
        type: 'screen',
        ariaLabel: `${n}${cls && x?.b ? `, ${x.b}` : ''}. Open screen.`,
        data: {
          n,
          run,
          pk,
          tw: d.tw,
          w: d.w,
          pad: d.pad,
          frame: d.frame,
          sys: SC[n]?.t ?? '',
          hl,
          age,
          cls,
          chip,
          steps: sn.steps,
          flipped,
          from,
          dim,
          quiet: cmp && hasChanges && !cls,
          status: capAt(n, run, pk)?.status,
        } as ScreenData,
      }
    })
  }, [scene, st, cmp, from, to, pk, flips, q, hasChanges, cFlows.length])

  const [pop, setPop] = useState<string | null>(null)
  const [hookCard, setHookCard] = useState<{ k: EMark; x: number; y: number } | null>(null)
  const hasHooks = useMemo(
    () => !!scene?.edges.some((e) => e.marks?.some((k) => k.kind === 'hook')),
    [scene],
  )
  const tapMark = useCallback(
    (k: EMark, e: RME) => setHookCard({ k, x: e.clientX, y: e.clientY }),
    [],
  )
  useEffect(() => {
    if (!hookCard) return
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setHookCard(null)
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [hookCard])
  const edges = useMemo(() => {
    if (!scene) return [] as Edge[]
    const mk = (c: string) => ({ type: MarkerType.ArrowClosed, width: 16, height: 16, color: c })
    return scene.edges.map((e): Edge => {
      const fork = e.base === 'mergeln' || e.base === 'splitln'
      const marks = e.marks
        ? markSpots(e.pts, e.marks.length).map((p, i) => ({ ...e.marks![i], ...p }))
        : undefined
      const fl = e.key ? model.E.get(e.key)?.flows : undefined
      return {
        id: e.id,
        source: e.a,
        target: e.b,
        type: 'route',
        zIndex: fork ? 4 : 0,
        markerEnd: fork ? undefined : mk(e.base === 'strip' ? 'var(--text-3)' : 'var(--border-2)'),
        data: {
          d: roundedPath(e.pts),
          cls: e.base,
          flows: fl ? [...fl] : undefined,
          marks,
        } as RouteData,
      }
    })
  }, [scene, model])

  /* ---------- camera ---------- */
  const onMove = useCallback((_: unknown, v: Viewport) => {
    const el = wrap.current
    if (!el) return
    el.style.setProperty('--ik', clamp(1 / v.zoom, 1, 3).toFixed(3))
    el.style.setProperty('--ik2', clamp(1 / v.zoom, 1, 1.7).toFixed(3))
    el.style.setProperty('--ikb', clamp(1 / v.zoom, 1, BADGE_MAX).toFixed(3))
  }, [])

  /* the changes in step order: strip by strip, along the flow (across wrapped rows); the whole map left to right */
  const anchors = useCallback((): Anchor[] => {
    if (!scene || !ready || !cmp) return []
    const H = dir === 'RIGHT'
    const lab = scene.nodes.filter((n) => n.kind === 'screen' && (n.note || hasLabel(st[n.n!])))
    lab.sort(
      (a, b) =>
        (a.strip ?? 0) - (b.strip ?? 0) ||
        (a.ord ?? 0) - (b.ord ?? 0) ||
        (H ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x),
    )
    return lab.map((sn) => {
      const x = st[sn.n!]
      const names =
        x?.cls === 'c-merge'
          ? [sn.n!, ...x.c!.sources!]
          : x?.cls === 'c-sghost'
            ? [sn.n!, ...x.c!.parts!]
            : [sn.n!]
      return {
        id: sn.id,
        group: scene.nodes
          .filter((o) => o.kind === 'screen' && o.strip === sn.strip && names.includes(o.n!))
          .map((o) => o.id),
      }
    })
  }, [scene, ready, cmp, dir, st])

  const pendingFit = useRef<Fit | null>(whole && !s.mapAll ? 'first' : 'all')
  const [fitTick, bump] = useReducer((x: number) => x + 1, 0)
  /* a fit is asked for or still moving the view: the page says it is busy (`data-busy`), so
     `trazo shot` does not picture the canvas before the nodes are in view */
  const [fitting, setFitting] = useState(true)
  const requestFit = useCallback((f: Fit) => {
    pendingFit.current = f
    setFitting(true)
    bump()
  }, [])
  /* the canvas changed size (a resized window, a phone turned): fit again once it settles, when
     React Flow has measured the new size too, so a strip fitted at 1280 px is not left too big */
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    let size = `${el.clientWidth}x${el.clientHeight}`
    let t = 0
    const ro = new ResizeObserver(() => {
      const now = `${el.clientWidth}x${el.clientHeight}`
      if (now === size) return
      size = now
      clearTimeout(t)
      t = window.setTimeout(() => requestFit('all'), 250)
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      clearTimeout(t)
    }
  }, [requestFit])
  const [ci, setCi] = useState(-1)
  const [navLabel, setNavLabel] = useState('')
  const showChange = useCallback(
    (i: number, L: Anchor[]) => {
      setCi(i)
      setNavLabel(`${i + 1} / ${L.length}`)
      requestFit({ ids: L[i].group, zoom: [0.6, 0.85] })
    },
    [requestFit],
  )

  /* Fit once the scene is built AND React Flow has placed and measured every node to fit; retry until then. */
  useEffect(() => {
    if (!ready || !scene || !pendingFit.current) return
    let tries = 0,
      t = 0
    const tick = () => {
      const f = pendingFit.current
      if (!f) return
      if (f === 'first') {
        pendingFit.current = null
        const L = anchors()
        if (L.length) showChange(0, L)
        else requestFit('all')
        return
      }
      const want =
        f === 'all'
          ? null
          : 'ids' in f
            ? f.ids
            : scene.nodes
                .filter((n) => n.kind === 'screen' && f.names.includes(n.n!))
                .map((n) => n.id)
      const zoom = f === 'all' ? undefined : f.zoom
      const ids = want?.length ? want : scene.nodes.map((n) => n.id)
      const placed = (id: string) => {
        // the internal node: `getNode` gives back the node passed in, which has no measured size
        const rn = rf.getInternalNode(id),
          sn = byId.get(id)
        return (
          !!rn &&
          !!sn &&
          !!rn.measured?.width &&
          Math.abs(rn.position.x - sn.x) < 1 &&
          Math.abs(rn.position.y - sn.y) < 1
        )
      }
      if (!ids.every(placed) && tries++ < 40) {
        t = window.setTimeout(tick, 50)
        return
      }
      pendingFit.current = null
      if (!want?.length)
        rf.fitView({ padding: FIT_PAD, maxZoom: 0.9, minZoom: 0.05, duration: FIT_MS })
      else
        rf.fitView({
          nodes: ids.map((id) => ({ id })),
          padding: FIT_PAD,
          maxZoom: zoom?.[1] ?? 0.9,
          minZoom: zoom?.[0] ?? 0.05,
          duration: FIT_MS,
        })
      // Calm once the move has ended, unless another fit was asked for meanwhile.
      window.setTimeout(() => {
        if (!pendingFit.current) setFitting(false)
      }, FIT_MS + 100)
    }
    t = window.setTimeout(tick, 30)
    return () => clearTimeout(t)
  }, [ready, scene, fitTick, nodes, byId, anchors, showChange, requestFit, rf])

  /* a new run pair, profile or direction keeps what is shown in view: the whole strip, or the first change of the whole map */
  const ctxKey = [from, to, pk, cmp, dir, whole ? '' : view?.w, whole ? '' : view?.h].join('|')
  const lastCtx = useRef(ctxKey)
  useEffect(() => {
    if (lastCtx.current === ctxKey) return
    lastCtx.current = ctxKey
    requestFit(whole ? 'first' : 'all')
  }, [ctxKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setCi(-1)
    setNavLabel('')
  }, [buildKey])

  const noChanges = useCallback(
    () =>
      app.notify(
        !cmp
          ? 'Compare is off'
          : whole
            ? `No changes between run ${from} and run ${to} on this profile`
            : `No changes in this flow between run ${from} and run ${to}`,
      ),
    [app, cmp, whole, from, to],
  )
  const focusChanges = useCallback(() => {
    const ids = (scene?.nodes || [])
      .filter((n) => n.kind === 'screen' && cmp && (n.cls || st[n.n!]?.cls))
      .map((n) => n.id)
    if (!ids.length) {
      noChanges()
      requestFit('all')
      return
    }
    requestFit({ ids, zoom: [0.05, 0.85] })
    setCi(-1)
    setNavLabel(`${ids.length} screens`)
  }, [scene, cmp, st, noChanges, requestFit])
  const nextChange = useCallback(
    (d: number) => {
      const L = anchors()
      if (!L.length) {
        noChanges()
        return
      }
      showChange(((ci < 0 && d < 0 ? 0 : ci) + d + L.length) % L.length, L)
    },
    [anchors, ci, showChange, noChanges],
  )
  const flipAll = useCallback(() => {
    const ch = Object.keys(st).filter(
      (n) =>
        (st[n].cls === 'c-changed' || st[n].cls === 'c-renamed') &&
        exists(n, from, pk) &&
        !model.ghosts.has(n),
    )
    if (!ch.length) {
      app.notify('Nothing to flip in this comparison')
      return
    }
    const on = !ch.every((n) => flips[n])
    set((p) => {
      const f = { ...p.flips }
      ch.forEach((n) => {
        f[n] = on
      })
      return { flips: f }
    })
    app.notify(
      on ? `Showing run ${from} (before)` : `Showing run ${to} (after)`,
      `${ch.length} changed screen${ch.length === 1 ? '' : 's'}`,
    )
  }, [st, from, to, flips, set, app, model])

  const pickFlow = useCallback(
    (id: string | null) => {
      set({ flow: id, cat: null, drawer: false, mapWhole: false })
      requestFit('all')
    },
    [set, requestFit],
  )
  const pickCat = useCallback(
    (c: Category | null) => {
      set({ cat: c, flow: null, drawer: false, mapWhole: false })
      requestFit('all')
    },
    [set, requestFit],
  )
  const showWhole = useCallback(
    (on: boolean) => {
      set({ mapWhole: on, drawer: false, ...(on ? { flow: null, cat: null } : {}) })
      requestFit('all')
    },
    [set, requestFit],
  )
  const goStep = useCallback(
    (i: number, n: string) => {
      const sn = scene?.nodes.find((x) => x.strip === 0 && x.si === i)
      requestFit(sn ? { ids: [sn.id], zoom: [0.5, 0.8] } : { names: [n], zoom: [0.5, 0.8] })
    },
    [scene, requestFit],
  )
  const clear = useCallback(() => {
    set({ flow: null, cat: null, search: '' })
    if (!whole) requestFit('all')
  }, [set, whole, requestFit])
  const searchRef = useRef<HTMLInputElement>(null)

  /* keyboard API for the shell */
  useEffect(() => {
    app.mapApi.current = {
      flipAll,
      nextChange,
      clear,
      focusSearch: () => {
        set({ drawer: true })
        setTimeout(() => searchRef.current?.focus(), 30)
      },
      zoom: (f) => rf.zoomTo(rf.getZoom() * f, { duration: 200 }),
    }
    return () => {
      app.mapApi.current = null
    }
  })

  /* ---------- hover popover ---------- */
  const popEl = useRef<HTMLDivElement>(null)
  const placePop = (e: RME) => {
    const p = popEl.current
    if (!p) return
    const r = p.getBoundingClientRect()
    let x = e.clientX + 18,
      y = e.clientY + 18
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 18
    if (y + r.height > innerHeight - 8) y = Math.max(8, innerHeight - r.height - 8)
    p.style.left = `${Math.max(8, x)}px`
    p.style.top = `${y}px`
  }

  /* ---------- side list ---------- */
  const nScreens = useMemo(() => SCREEN_NAMES.filter((n) => exists(n, to, pk)).length, [to, pk])
  const flowsShown = FLOWS.filter(
    (f) =>
      !q ||
      f.id.includes(q) ||
      f.title.toLowerCase().includes(q) ||
      f.cat.includes(q) ||
      catLabel(f.cat).toLowerCase().includes(q),
  )
  const shownSteps = useMemo(
    () => (shownFlow ? flowSteps(shownFlow, to, pk) : null),
    [shownFlow, to, pk],
  )

  const dirChange = (d: Dir) => {
    set({ dir: d })
    try {
      localStorage.setItem('trazo-map-dir', d)
    } catch {
      /* storage blocked */
    }
  }
  const nAnchors = anchors().length
  // the routes no flow reached: last in the list, folded until the viewer opens them (kept in this browser)
  const [unvOpen, setUnvOpen] = useState(() => {
    try {
      return localStorage.getItem('trazo-map-unvisited') === 'open'
    } catch {
      return false /* storage blocked */
    }
  })
  const toggleUnv = () => {
    setUnvOpen(!unvOpen)
    try {
      localStorage.setItem('trazo-map-unvisited', unvOpen ? 'closed' : 'open')
    } catch {
      /* storage blocked */
    }
  }

  return (
    <div className="mapv">
      <aside className={`mside${s.drawer ? ' open' : ''}`} aria-label="Flows by category">
        <div className="blk">
          <SearchField
            aria-label="Search screens and flows"
            value={search}
            onChange={(v) => set({ search: v })}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                set({ search: '' })
                ;(e.target as HTMLElement).blur()
              }
            }}
          >
            <Label className="sr">Search screens and flows</Label>
            <SearchField.Group>
              <SearchField.SearchIcon />
              <SearchField.Input ref={searchRef} placeholder="Search screens and flows" />
              <SearchField.ClearButton />
            </SearchField.Group>
          </SearchField>
        </div>
        <div className="fl">
          <button
            type="button"
            className="fli whole"
            data-on={whole}
            aria-pressed={whole}
            onClick={() => showWhole(true)}
          >
            <span className="t1">Whole map</span>
            <span className="cnt">{nScreens} screens</span>
          </button>
          {CATEGORIES.map((c) => {
            const fl = flowsShown.filter((f) => f.cat === c)
            if (!fl.length) return null
            return (
              <div key={c}>
                <button
                  type="button"
                  className="cath"
                  data-on={cat === c}
                  aria-pressed={cat === c}
                  onClick={() => pickCat(cat === c ? null : c)}
                  title={`Show every ${catLabel(c)} flow`}
                >
                  <CatIcon c={c} />
                  <span className="cn">{catLabel(c)}</span>
                </button>
                {fl.map((f) => {
                  const on = shownFlow === f.id
                  return (
                    <div key={f.id}>
                      <button
                        type="button"
                        className="fli"
                        data-on={on}
                        aria-pressed={on}
                        title={f.id}
                        onClick={() => pickFlow(flow === f.id ? null : f.id)}
                      >
                        <span className="t1">{f.title}</span>
                        <span className="cnt">{flowScreens(f.id, to, pk).length} screens</span>
                        {f.t.length > 1 && (
                          <span className="sysrow">
                            {f.t.map((t) => (
                              <SysIcon key={t} s={t} size={13} title={sysLabel(t)} />
                            ))}
                          </span>
                        )}
                      </button>
                      {on && shownSteps && (
                        <ol className="steps">
                          {shownSteps.map((x, i) => (
                            <li key={i}>
                              <button
                                type="button"
                                className="stp"
                                title={x[1] ? `Next: ${x[1]}` : 'Last step'}
                                onClick={() => goStep(i, x[0])}
                              >
                                <span className="no">{i + 1}</span>
                                <span className="sn">{x[0]}</span>
                                <SysIcon
                                  s={SC[x[0]]?.t ?? ''}
                                  size={13}
                                  title={sysLabel(SC[x[0]]?.t ?? '')}
                                />
                              </button>
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          })}
          {whole && model.unvisited.length > 0 && (
            <div className="unvl">
              <button
                type="button"
                className="cath"
                aria-expanded={unvOpen}
                onClick={toggleUnv}
                title="Listed routes no flow reached"
              >
                <span className="fold" aria-hidden="true">
                  {unvOpen ? '▾' : '▸'}
                </span>
                <span className="cn">Not visited</span>
                <span className="cc">{model.unvisited.length}</span>
              </button>
              {unvOpen && (
                <ol className="steps">
                  {model.unvisited.map((u) => (
                    <li key={u.id}>
                      <button
                        type="button"
                        className="stp"
                        title={`${u.target}: no step reached ${u.route} up to run ${to}`}
                        onClick={() =>
                          rf.fitView({ nodes: [{ id: u.id }], duration: 300, maxZoom: 1 })
                        }
                      >
                        <span className="sn mono">{u.route}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
          {!flowsShown.length && <div className="empty">No flow matches “{search}”.</div>}
        </div>
      </aside>

      <div className="mapmain">
        {/* toolbar: part of the layout, above the canvas, so nothing on the map sits under it */}
        <div className="mtool" role="toolbar" aria-label="Map tools">
          <Button
            size="sm"
            variant="secondary"
            className="drawer-btn"
            onPress={() => set({ drawer: !s.drawer })}
          >
            ☰ Flows
          </Button>
          <Button size="sm" variant="secondary" onPress={() => showWhole(!whole)}>
            {whole ? '← Back to the flow' : 'Whole map'}
          </Button>
          {!whole && hasHooks && (
            <span className="mlegend">
              <span className="mlegend-bolt">
                <KindIcon kind="backend" size={13} />
              </span>
              A step without a screen: a request to the test server. Tap one to see which.
            </span>
          )}
          <span className="grow" />
          <div className="mt-grp">
            <Tooltip delay={300}>
              <Button
                size="sm"
                variant="secondary"
                isIconOnly
                aria-label="Previous change"
                onPress={() => nextChange(-1)}
              >
                {Icons.prev}
              </Button>
              <Tooltip.Content>Previous change</Tooltip.Content>
            </Tooltip>
            <Button size="sm" variant="primary" onPress={() => nextChange(1)}>
              Next change
            </Button>
            <span className="mt-count mono">
              {navLabel || `${nAnchors} change${nAnchors === 1 ? '' : 's'}`}
            </span>
            <DirButtons dir={dir} onChange={dirChange} />
            <Dropdown>
              <Button size="sm" variant="secondary" isIconOnly aria-label="More map options">
                {MoreIcon}
              </Button>
              <Dropdown.Popover placement="bottom end" className="min-w-[250px]">
                <Dropdown.Menu
                  aria-label="More map options"
                  onAction={(k) => {
                    if (k === 'focus') focusChanges()
                    if (k === 'flip') flipAll()
                  }}
                >
                  <Dropdown.Section
                    selectionMode="multiple"
                    selectedKeys={cmp ? ['compare'] : []}
                    onSelectionChange={(k: Selection) =>
                      set({ compare: k === 'all' || k.has('compare') })
                    }
                  >
                    <Dropdown.Item id="compare" textValue="Compare runs">
                      <Dropdown.ItemIndicator />
                      <Label>
                        Compare run {from} → {to}
                      </Label>
                    </Dropdown.Item>
                  </Dropdown.Section>
                  <Separator />
                  <Dropdown.Section>
                    <Dropdown.Item id="focus" textValue="Focus changes">
                      <Label>Focus changes</Label>
                    </Dropdown.Item>
                    <Dropdown.Item id="flip" textValue="Before / after">
                      <Label>Before / after</Label>
                    </Dropdown.Item>
                  </Dropdown.Section>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          </div>
        </div>

        <div className="canvas" ref={wrap}>
          {(!ready || fitting) && <span data-busy="map" hidden />}
          {!scene && (
            <div className="empty" style={{ paddingTop: 80 }}>
              Laying out the map…
            </div>
          )}
          <MarkTap.Provider value={tapMark}>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              forceColorMode={s.theme}
              onMove={onMove}
              minZoom={0.05}
              maxZoom={1.6}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              zoomOnDoubleClick={false}
              proOptions={{ hideAttribution: true }}
              onlyRenderVisibleElements={false}
              onNodeClick={(_, n) => {
                if (n.type === 'head') {
                  const h = n.data as HeadData
                  if (h.multi) pickFlow(h.flow)
                  return
                }
                if (n.type === 'route') {
                  const r = n.data as RouteNodeData
                  app.notify(
                    `${r.route}: not visited`,
                    `No step of the runs up to run ${to} reached this route on this profile.`,
                  )
                  return
                }
                setPop(null)
                app.openScreen((n.data as ScreenData).n)
              }}
              onNodeMouseEnter={(e, n) => {
                if (n.type !== 'screen') return
                setPop((n.data as ScreenData).n)
                requestAnimationFrame(() => placePop(e))
              }}
              onNodeMouseMove={(e, n) => {
                if (n.type === 'screen') placePop(e)
              }}
              onNodeMouseLeave={() => setPop(null)}
              onMoveStart={() => {
                setPop(null)
                setHookCard(null)
              }}
              onEdgeClick={(_, e) => {
                const fl = (e.data as RouteData | undefined)?.flows
                if (fl?.length)
                  app.notify(
                    `${byId.get(e.source)?.n ?? e.source} → ${byId.get(e.target)?.n ?? e.target}`,
                    `Used by ${fl.length} flow${fl.length === 1 ? '' : 's'}: ${fl.map((id) => flowById(id).title).join(' · ')}`,
                  )
              }}
              onPaneClick={() => {
                set({ drawer: false })
                setHookCard(null)
              }}
            >
              {/* the flow strips fit the canvas whole, so the minimap would only cover screens; keep it for the whole map, unless it is fitted whole already (the link preview) */}
              {whole && !s.mapBare && (
                <MiniMap
                  pannable
                  zoomable
                  position="bottom-right"
                  nodeStrokeWidth={0}
                  nodeBorderRadius={4}
                  maskColor="color-mix(in oklab, var(--background) 55%, transparent)"
                  nodeColor={(n) =>
                    n.type === 'head'
                      ? 'transparent'
                      : n.type === 'route'
                        ? 'var(--panel-3)'
                        : KIND_COLOR[(n.data as ScreenData).cls || ''] || 'var(--border-2)'
                  }
                />
              )}
              <Controls position="bottom-left" showInteractive={false} />
            </ReactFlow>
          </MarkTap.Provider>
        </div>
        <TimeBar />
      </div>

      {hookCard?.k.hook && (
        <HookCard k={hookCard.k} x={hookCard.x} y={hookCard.y} onClose={() => setHookCard(null)} />
      )}
      <div ref={popEl} className={`pop${pop ? ' on' : ''}`} aria-hidden="true">
        {pop && (
          <Card className="p-3" style={{ boxShadow: 'var(--shadow-3)' }}>
            <PopBody n={pop} st={(cmp && st[pop]) || {}} to={to} pk={pk} />
          </Card>
        )}
      </div>
    </div>
  )
}

/* A backend step's card: what it is for, the request it made, how it went. It stays until a tap elsewhere,
   Escape or its close button, so the request can be read or copied. */
const HOOK_CARD_W = 380
function HookCard({ k, x, y, onClose }: { k: EMark; x: number; y: number; onClose: () => void }) {
  const h = k.hook
  if (!h) return null
  const ok = h.result === 'ok'
  const left = Math.max(8, Math.min(x + 14, innerWidth - HOOK_CARD_W - 8))
  const top = Math.max(8, Math.min(y + 14, innerHeight - 240))
  return (
    <div
      className="hookcard"
      style={{ left, top, width: HOOK_CARD_W }}
      role="dialog"
      aria-label={`Step ${h.step}`}
    >
      <Card className="p-3" style={{ boxShadow: 'var(--shadow-3)' }}>
        <div className="hc-head">
          <SysIcon s={h.target} size={14} />
          <b>Step {h.step}</b>
          <span className="faint">{sysLabel(h.target)}</span>
          <span className="grow" />
          <span className={`hc-res ${ok ? 'ok' : 'bad'}`}>
            {ok ? 'ok' : h.result} · {h.ms < 1000 ? `${h.ms} ms` : `${(h.ms / 1000).toFixed(1)} s`}
          </span>
          <button type="button" className="hc-x" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        {h.note && <p className="hc-note">{h.note}</p>}
        {h.request ? (
          <code className="hc-req mono">{h.request}</code>
        ) : (
          <p className="hc-none faint">
            This run did not keep the request: it ran before Trazo recorded it.
          </p>
        )}
        {h.error && <p className="hc-err">{h.error}</p>}
        <p className="hc-flow faint">in “{flowById(h.flow).title}”</p>
      </Card>
    </div>
  )
}

/* the time slider: walks every run in time order. Each screen shows its latest capture at or before
   the run; the comparison is with the picked profile's run before that. */
function TimeBar() {
  const { s, set } = useApp()
  const N = RUNS.length
  if (N < 2) return null
  const plat = PROFILES[s.prof]?.plat
  const pick = (v: number) => {
    const to = clamp(v, 2, N)
    const own = plat ? lastRunOf(plat, to) : 0
    const prev = plat && own > 1 ? lastRunOf(plat, own - 1) : 0
    const from = prev >= 1 && prev < to ? prev : to - 1
    set({ from, to })
  }
  const r = RUNS[s.to - 1]
  return (
    <div className="mtime">
      <span className="mt-lbl">
        Run <b className="mono">{s.to}</b>
        {r && (
          <span className="mt-sub">
            {' '}
            · {platWord(r.plat)} · {r.date}
          </span>
        )}
      </span>
      <Slider
        aria-label="Run shown on the map"
        className="mt-slider"
        minValue={2}
        maxValue={N}
        step={1}
        value={s.to}
        onChange={(v) => pick(Array.isArray(v) ? (v[0] as number) : v)}
      >
        <Slider.Track>
          <Slider.Fill />
          <Slider.Thumb />
        </Slider.Track>
      </Slider>
      <span className="mt-sub">compared with run {s.from}</span>
    </div>
  )
}

function DirButtons({ dir, onChange }: { dir: Dir; onChange(d: Dir): void }) {
  return (
    <ToggleButtonGroup
      aria-label="Map direction"
      size="sm"
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[dir]}
      onSelectionChange={(k) => {
        const d = [...k][0] as Dir | undefined
        if (d) onChange(d)
      }}
    >
      <Tooltip delay={300}>
        <ToggleButton id="RIGHT" isIconOnly aria-label="Left to right">
          {Icons.right}
        </ToggleButton>
        <Tooltip.Content>Left to right</Tooltip.Content>
      </Tooltip>
      <Tooltip delay={300}>
        <ToggleButton id="DOWN" isIconOnly aria-label="Top to bottom">
          <ToggleButtonGroup.Separator />
          {Icons.down}
        </ToggleButton>
        <Tooltip.Content>Top to bottom</Tooltip.Content>
      </Tooltip>
    </ToggleButtonGroup>
  )
}

/* the kind label on a map node: one line of detail; the hover card has the rest */
function chipFor(n: string, x: MState, from: number, to: number, pk: ProfKey) {
  const cs = changeFor(n, from, to, pk).filter((c) => c.kind !== 'masked')
  const bug = cs.some((c) => c.label === 'bug')
  const first = cs.find((c) => c.kind === 'changed' && c.screen === n)?.sentences[0] ?? ''
  let k = '',
    d = ''
  switch (x.cls) {
    case 'c-changed':
      k = 'changed'
      d = first.length > 48 ? `${first.slice(0, 47)}…` : first
      break
    case 'c-new':
      k = 'new'
      d = `since run ${x.c ? x.c.run : to}`
      break
    case 'c-gone':
      k = 'gone'
      d = `not in run ${to}`
      break
    case 'c-merge':
      k = 'possible merge'
      d = `${x.c?.sources?.length ?? 0} → 1${x.c?.overlap != null ? ` · ${x.c.overlap}%` : ''}`
      break
    case 'c-sghost':
      k = 'possible split'
      d = `→ ${(x.c?.parts ?? []).join(' + ')}`
      break
    case 'c-renamed':
      k = 'renamed'
      d = `was ${x.c?.from ?? '?'}`
      break
  }
  return { k, d, bug }
}

/* hover: before → after, and when the screen last changed */
function PopBody({ n, st, to, pk }: { n: string; st: MState; to: number; pk: ProfKey }) {
  const [sw, sh] = sizeOf(n, pk)
  const W = sw > sh ? 250 : 128
  const col = (key: string, el: React.ReactNode, cap: string) => (
    <div key={key}>
      {el}
      <div className="cap">{cap}</div>
    </div>
  )
  const kind = st.cls
    ? (st.cls
        .replace('c-', '')
        .replace('mghost', 'merge')
        .replace('sghost', 'split') as Change['kind'])
    : null
  const c = st.c
  const shot = (name: string, run: number, width = W, hl?: string) => (
    <ShotAt key={name + run} name={name} run={run} pk={pk} width={width} hl={hl} />
  )
  let row: React.ReactNode
  if (!st.cls || !c)
    row = col(
      'a',
      shot(n, to),
      `run ${to}${ageAt(n, to, pk) ? ` · captured ${ageAt(n, to, pk)} runs earlier` : ''}`,
    )
  else if (st.cls === 'c-merge' || st.cls === 'c-mghost')
    row = (
      <>
        {col(
          'b',
          <div style={{ display: 'flex', gap: 4 }}>
            {(c.sources ?? []).map((x) => shot(x, c.prev, W * 0.62))}
          </div>,
          `run ${c.prev} · ${(c.sources ?? []).join(', ')}`,
        )}
        {col('a', shot(c.screen, c.run), `run ${c.run} · ${c.screen}`)}
      </>
    )
  else if (st.cls === 'c-split' || st.cls === 'c-sghost')
    row = (
      <>
        {col('b', shot(c.source ?? n, c.prev), `run ${c.prev} · ${c.source}`)}
        {col(
          'a',
          <div style={{ display: 'flex', gap: 4 }}>
            {(c.parts ?? []).map((x) => shot(x, c.run, W * 0.8))}
          </div>,
          `run ${c.run} · ${(c.parts ?? []).join(' + ')}`,
        )}
      </>
    )
  else if (st.cls === 'c-gone')
    row = (
      <>
        {col('b', shot(n, c.prev), `run ${c.prev}`)}
        {col(
          'a',
          <GhostW name={n} pk={pk} width={W}>
            not reached in run {c.run}
          </GhostW>,
          `run ${c.run}`,
        )}
      </>
    )
  else if (st.cls === 'c-new')
    row = (
      <>
        {col(
          'b',
          <GhostW name={n} pk={pk} width={W}>
            not in run {c.prev}
          </GhostW>,
          `run ${c.prev}`,
        )}
        {col('a', shot(n, c.run), `run ${c.run}`)}
      </>
    )
  else if (st.cls === 'c-renamed')
    row = (
      <>
        {col('b', shot(c.from ?? n, c.prev), `run ${c.prev} · ${c.from}`)}
        {col(
          'a',
          shot(n, c.run),
          `run ${c.run} · ${n}${c.sim != null ? ` · ${c.sim}% shared text` : ''}`,
        )}
      </>
    )
  else
    row = (
      <>
        {col('b', shot(n, c.prev), `before · run ${c.prev}`)}
        {col('a', shot(n, c.run, W, c.raw.highlight), `after · run ${c.run}`)}
      </>
    )
  const last = lastChangeRun(n, to, pk)
  return (
    <>
      <div className="ph2">
        <SysIcon s={SC[n]?.t ?? ''} size={14} />
        <span className="mono" style={{ fontWeight: 600 }}>
          {n}
        </span>
        {kind && <KindBadge k={kind} />}
        {c && <LabelPill c={c} />}
      </div>
      <div className="pr">{row}</div>
      {c && (
        <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 10, maxWidth: W * 2 + 40 }}>
          {c.reason}
        </div>
      )}
      <div className="faint" style={{ fontSize: 11, marginTop: 8 }}>
        {`Last change · run ${last} · `}
        {sysLabel(SC[n]?.t ?? '')} · click to open
      </div>
    </>
  )
}
