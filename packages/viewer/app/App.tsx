import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Button,
  Chip,
  Label,
  ListBox,
  Modal,
  Select,
  Toast,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  toast,
} from '@heroui/react'
import {
  CHANGES,
  FLOWS,
  isSite,
  M,
  PROF_KEYS,
  PROFILES,
  platWord,
  RUNS,
  clamp,
  type Change,
  type ProfKey,
} from './data'
import { AppCtx, VIEWS, type AppState, type Ctx, type MapApi, type View } from './state'
import { Icons, K, PICON, profWord } from './ui'
import { MapView } from './views/MapView'
import { Overview } from './views/Overview'
import { Review, reviewList } from './views/Review'
import { ScreenView } from './views/ScreenView'
import { FlowsView } from './views/FlowsView'
import { RunsView } from './views/RunsView'
import { AgentView } from './views/AgentView'

function loadDir(): 'RIGHT' | 'DOWN' {
  try {
    const d = localStorage.getItem('trazo-map-dir')
    if (d === 'RIGHT' || d === 'DOWN') return d
  } catch {
    /* storage blocked */
  }
  return 'RIGHT'
}
function loadTheme(): 'light' | 'dark' {
  try {
    const t = localStorage.getItem('trazo-theme')
    if (t === 'dark' || t === 'light') return t
  } catch {
    /* storage blocked */
  }
  return 'light'
}

/* Start on the model: the last two runs of the first profile, the first flow. */
function initial(): AppState {
  const prof = PROF_KEYS[0] ?? ''
  const mine = RUNS.filter((r) => r.prof === prof)
  const to = mine.at(-1)?.n ?? RUNS.length
  const from = mine.at(-2)?.n ?? Math.max(1, to - 1)
  const last = RUNS.at(-1)
  const flow = FLOWS[0]?.id ?? ''
  return {
    view: 'overview',
    from: Math.min(from, Math.max(1, to - 1)),
    to: Math.max(to, Math.min(2, RUNS.length)),
    prof,
    theme: loadTheme(),
    flow: null,
    cat: null,
    search: '',
    compare: true,
    flips: {},
    dir: loadDir(),
    drawer: false,
    mapWhole: false,
    screen: CHANGES.at(-1)?.screen ?? Object.keys(M.screens)[0] ?? '',
    mode: 'highlight',
    fade: 50,
    swipe: 50,
    rsel: 0,
    rscope: 'all',
    rf: { status: 'open', kind: 'all', label: 'all', prof: 'all' },
    decided: {},
    fd: { flow, from, to },
    runs: { run: last?.n ?? 1, plat: last?.plat ?? 'web', step: 1, flow },
  }
}

const NAV: { v: View; label: string }[] = [
  { v: 'overview', label: 'Overview' },
  { v: 'map', label: 'Map' },
  { v: 'review', label: 'Review' },
  { v: 'flows', label: 'Flows' },
  { v: 'runs', label: 'Runs' },
  { v: 'agent', label: 'Agent' },
]

export function App() {
  const [s, setS] = useState<AppState>(() => {
    const h = location.hash.slice(1) as View
    return { ...initial(), view: VIEWS.includes(h) ? h : 'overview' }
  })
  const [help, setHelp] = useState(false)
  const mapApi = useRef<MapApi | null>(null)
  const sRef = useRef(s)
  sRef.current = s

  const set = useCallback<Ctx['set']>(
    (p) => setS((prev) => ({ ...prev, ...(typeof p === 'function' ? p(prev) : p) })),
    [],
  )
  const notify = useCallback<Ctx['notify']>((msg, desc, variant = 'default') => {
    toast(msg, { description: desc, variant, timeout: 2600 })
  }, [])
  const go = useCallback(
    (v: View) => {
      set({ view: v })
      try {
        history.replaceState(null, '', `#${v}`)
      } catch {
        /* file:// */
      }
    },
    [set],
  )
  const ctx = useMemo<Ctx>(
    () => ({
      s,
      set,
      go,
      notify,
      mapApi,
      openHelp: () => setHelp(true),
      openScreen: (n) => {
        set({ screen: n })
        go('screen')
      },
      openChange: (c0: Change | string) => {
        const c = typeof c0 === 'string' ? CHANGES.find((x) => x.id === c0) : c0
        if (!c) return
        // A site's change shows with the app profile of the run it was seen in.
        const site = isSite(c.screen)
        const prof = site ? RUNS[c.run - 1]?.prof || sRef.current.prof : c.prof
        set({ from: c.prev, to: c.run, prof, screen: c.screen })
        go('screen')
        notify(`Run ${c.prev} → ${c.run}`, profWord(c.prof))
      },
      decide: (id, how) => {
        const c = CHANGES.find((x) => x.id === id)
        if (!c) return
        set((p) => ({ decided: { ...p.decided, [id]: how } }))
        if (how === 'accepted')
          notify(
            `✓ Accepted ${c.screen}`,
            `Run ${c.run} is the new baseline · local viewer only`,
            'success',
          )
        else
          notify(
            `✕ Rejected ${c.screen}`,
            `Stays a bug; the baseline keeps run ${c.prev} · local viewer only`,
            'danger',
          )
      },
      undo: (id) => {
        set((p) => {
          const d = { ...p.decided }
          delete d[id]
          return { decided: d }
        })
        notify('Undone')
      },
      setCompare: (f, t) =>
        set((p) => {
          const N = Math.max(2, RUNS.length)
          if (f >= t) {
            if (f !== p.from) t = Math.min(N, f + 1)
            else f = Math.max(1, t - 1)
          }
          let from = clamp(f, 1, N - 1)
          const to = clamp(t, 2, N)
          if (from >= to) from = to - 1
          return { from, to }
        }),
      shift: (d) =>
        set((p) => {
          const f = p.from + d,
            t = p.to + d
          return f < 1 || t > RUNS.length ? {} : { from: f, to: t }
        }),
    }),
    [s, set, go, notify],
  )

  /* theme: HeroUI reads data-theme / class on <html> */
  useEffect(() => {
    const el = document.documentElement
    el.dataset.theme = s.theme
    el.classList.remove('light', 'dark')
    el.classList.add(s.theme)
    try {
      localStorage.setItem('trazo-theme', s.theme)
    } catch {
      /* storage blocked */
    }
  }, [s.theme])

  /* keyboard */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (
        t.closest?.('input,select,textarea,[role=listbox],[role=dialog]') ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      )
        return
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const st = sRef.current
      if (k === '?') {
        setHelp(true)
        return
      }
      if (st.view === 'review') {
        const L = reviewList(st)
        if (k === 'j') set({ rsel: clamp(st.rsel + 1, 0, Math.max(0, L.length - 1)) })
        if (k === 'k') set({ rsel: clamp(st.rsel - 1, 0, Math.max(0, L.length - 1)) })
        if (k === 'a' || k === 'x') {
          const c = L[st.rsel]
          if (c && !st.decided[c.id] && c.kind !== 'masked') {
            ctx.decide(c.id, k === 'a' ? 'accepted' : 'rejected')
            if (st.rf.status !== 'open') set({ rsel: clamp(st.rsel + 1, 0, L.length - 1) })
          }
        }
        if (k === 'Enter' && !t.closest?.('button')) {
          const c = L[st.rsel]
          if (c) ctx.openChange(c)
        }
      }
      if (st.view === 'overview' && (k === 'j' || k === 'k')) go('review')
      if (st.view === 'screen') {
        if (['1', '2', '3', '4'].includes(k))
          set({ mode: (['side', 'swipe', 'fade', 'highlight'] as const)[+k - 1] })
        if (k === 'Escape') go('map')
      }
      if (st.view === 'map' && mapApi.current) {
        const m = mapApi.current
        if (k === 'f') m.flipAll()
        if (k === 'n') m.nextChange(1)
        if (k === 'p') m.nextChange(-1)
        if (k === '/') {
          e.preventDefault()
          m.focusSearch()
        }
        if (k === 'Escape') m.clear()
        if (k === '+' || k === '=') m.zoom(1.2)
        if (k === '-') m.zoom(1 / 1.2)
      }
      if (k === '[') ctx.shift(-1)
      if (k === ']') ctx.shift(1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [ctx, set, go])

  const ownRuns = s.view === 'runs' || s.view === 'agent' || s.view === 'flows'
  const runItems = RUNS.map((r) => ({ id: String(r.n), label: `Run ${r.n} · ${platWord(r.plat)}` }))

  return (
    <AppCtx.Provider value={ctx}>
      <div className="app">
        <nav className="rail" aria-label="Views">
          <div className="logo" aria-hidden="true">
            T
          </div>
          {NAV.map((n) => {
            const on = n.v === (s.view === 'screen' ? 'map' : s.view)
            return (
              <Tooltip key={n.v} delay={200}>
                <Button
                  isIconOnly
                  variant="ghost"
                  aria-label={n.label}
                  aria-current={on ? 'page' : undefined}
                  data-on={on}
                  className="rbtn"
                  onPress={() => go(n.v)}
                >
                  {Icons[n.v as keyof typeof Icons]}
                </Button>
                <Tooltip.Content placement="right">{n.label}</Tooltip.Content>
              </Tooltip>
            )
          })}
        </nav>

        <header className="top">
          <div className="proj">
            <span className="dot" aria-hidden="true" />
            Trazo
          </div>
          <Chip
            size="sm"
            variant="soft"
            title={`Model built ${new Date(M.built).toLocaleString()}`}
          >
            {M.readOnly ? 'Read-only' : 'Local'}
          </Chip>
          <div className="grow" />
          <div
            className={`cmp${ownRuns ? ' dim' : ''}`}
            title={ownRuns ? 'This view picks its own runs' : undefined}
          >
            <span className="lbl">Compare</span>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="Previous run pair"
              isDisabled={s.from <= 1}
              onPress={() => ctx.shift(-1)}
            >
              {Icons.prev}
            </Button>
            <RunSelect
              label="From run"
              value={s.from}
              items={runItems}
              disabled={runItems.filter((r) => +r.id >= s.to).map((r) => r.id)}
              onChange={(v) => ctx.setCompare(v, s.to)}
            />
            <span className="faint">→</span>
            <RunSelect
              label="To run"
              value={s.to}
              items={runItems}
              disabled={runItems.filter((r) => +r.id <= s.from).map((r) => r.id)}
              onChange={(v) => ctx.setCompare(s.from, v)}
            />
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="Next run pair"
              isDisabled={s.to >= RUNS.length}
              onPress={() => ctx.shift(1)}
            >
              {Icons.next}
            </Button>
          </div>
          <ToggleButtonGroup
            aria-label="Device profile"
            size="sm"
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[s.prof]}
            onSelectionChange={(keys) => {
              const k = [...keys][0] as ProfKey | undefined
              if (k) set({ prof: k })
            }}
            style={{ opacity: s.view === 'runs' || s.view === 'agent' ? 0.45 : undefined }}
          >
            {PROF_KEYS.map((k, i) => (
              <Tooltip key={k} delay={200}>
                <ToggleButton id={k} aria-label={profWord(k)} isIconOnly>
                  {i > 0 && <ToggleButtonGroup.Separator />}
                  <span className="prof-ico" style={{ display: 'inline-flex' }}>
                    {PICON[PROFILES[k]?.icon ?? 'phone']}
                  </span>
                </ToggleButton>
                <Tooltip.Content>{profWord(k)}</Tooltip.Content>
              </Tooltip>
            ))}
          </ToggleButtonGroup>
          <Tooltip delay={200}>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              className="helpq"
              aria-label="Keyboard shortcuts"
              onPress={() => setHelp(true)}
            >
              ?
            </Button>
            <Tooltip.Content>Keyboard shortcuts</Tooltip.Content>
          </Tooltip>
          <Button
            isIconOnly
            size="sm"
            variant="outline"
            aria-label={s.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            onPress={() => set({ theme: s.theme === 'dark' ? 'light' : 'dark' })}
          >
            {s.theme === 'dark' ? Icons.sun : Icons.moon}
          </Button>
        </header>

        <main className="main">
          {s.view === 'overview' && (
            <section className="view" aria-label="Overview">
              <Overview />
            </section>
          )}
          {s.view === 'map' && (
            <section className="view" style={{ overflow: 'hidden' }} aria-label="Map">
              <MapView />
            </section>
          )}
          {s.view === 'review' && (
            <section className="view" aria-label="Review">
              <Review />
            </section>
          )}
          {s.view === 'screen' && (
            <section className="view" aria-label="Screen">
              <ScreenView />
            </section>
          )}
          {s.view === 'flows' && (
            <section className="view" aria-label="Flows">
              <FlowsView />
            </section>
          )}
          {s.view === 'runs' && (
            <section className="view" aria-label="Runs">
              <RunsView />
            </section>
          )}
          {s.view === 'agent' && (
            <section className="view" aria-label="Agent">
              <AgentView />
            </section>
          )}
        </main>
      </div>

      <Modal.Backdrop isOpen={help} onOpenChange={setHelp}>
        <Modal.Container>
          <Modal.Dialog className="sm:max-w-[460px]">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Heading>Keyboard shortcuts</Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              <div className="kv" style={{ gridTemplateColumns: 'auto 1fr', rowGap: 8 }}>
                {(
                  [
                    [
                      'Review',
                      <>
                        <K>J</K> <K>K</K> next / previous · <K>A</K> accept · <K>X</K> reject ·{' '}
                        <K>Enter</K> open
                      </>,
                    ],
                    [
                      'Screen',
                      <>
                        <K>1</K>–<K>4</K> side · swipe · fade · highlight · <K>Esc</K> back to map
                      </>,
                    ],
                    [
                      'Map',
                      <>
                        <K>N</K> <K>P</K> next / previous change · <K>F</K> flip · <K>/</K> search ·{' '}
                        <K>Esc</K> clear · <K>+</K> <K>−</K> zoom
                      </>,
                    ],
                    [
                      'Anywhere',
                      <>
                        <K>[</K> <K>]</K> previous / next run pair · <K>?</K> this list
                      </>,
                    ],
                  ] as const
                ).map(([a, b]) => (
                  <div key={a} style={{ display: 'contents' }}>
                    <dt>{a}</dt>
                    <dd style={{ fontFamily: 'inherit' }}>{b}</dd>
                  </div>
                ))}
              </div>
            </Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
      <Toast.Provider placement="top" className="trazo-toasts" />
    </AppCtx.Provider>
  )
}

function RunSelect({
  label,
  value,
  items,
  disabled,
  onChange,
}: {
  label: string
  value: number
  items: { id: string; label: string }[]
  disabled: string[]
  onChange(v: number): void
}) {
  return (
    <Select
      aria-label={label}
      value={String(value)}
      onChange={(v) => {
        if (v != null && !Array.isArray(v)) onChange(+v)
      }}
      disabledKeys={disabled}
      className="w-[150px]"
      variant="secondary"
    >
      <Label className="sr">{label}</Label>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {items.map((r) => (
            <ListBox.Item key={r.id} id={r.id} textValue={r.label}>
              {r.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  )
}
