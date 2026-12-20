import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Button,
  Chip,
  Label,
  ListBox,
  Modal,
  Select,
  TextArea,
  TextField,
  Toast,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  toast,
} from '@heroui/react'
import {
  acceptTargets,
  CHANGES,
  canAccept,
  FLOWS,
  isAccepted,
  isPartlyAccepted,
  isSite,
  M,
  PROF_KEYS,
  PROFILES,
  platWord,
  RUNS,
  SC,
  clamp,
  runId,
  type Change,
  type ProfKey,
} from './data'
import { AppCtx, VIEWS, type AppState, type Ctx, type MapApi, type View } from './state'
import { Icons, K, KindIcon, PICON, profWord } from './ui'
import { MapView } from './views/MapView'
import { Overview } from './views/Overview'
import { Review, reviewList } from './views/Review'
import { ScreenView } from './views/ScreenView'
import { FlowsView } from './views/FlowsView'
import { RunsView } from './views/RunsView'
import { AgentView } from './views/AgentView'
import { loadModel } from './model'

/** The local server's write routes (`trazo serve`); a hosted viewer has none. */
async function post(path: string, body: Record<string, unknown>): Promise<void> {
  const res = await fetch(`api/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (res.ok) return
  const j = (await res.json().catch(() => ({}))) as { error?: string }
  throw new Error(j.error ?? `${res.status} ${res.statusText}`)
}

interface LabelAsk {
  c: Change
  verdict: 'bug' | 'intended'
  reason: string
}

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
  // The newest run's profile: the viewer opens on the latest run, whatever its platform.
  const prof = RUNS.findLast((r) => PROF_KEYS.includes(r.prof))?.prof ?? PROF_KEYS[0] ?? ''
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
    mapAll: false,
    mapBare: false,
    screen: CHANGES.at(-1)?.screen ?? M.screens[0]?.key ?? '',
    mode: 'highlight',
    fade: 50,
    swipe: 50,
    rsel: 0,
    rscope: 'all',
    rf: { status: 'open', kind: 'all', label: 'all', prof: 'all' },
    ver: 0,
    fd: { flow, from, to },
    runs: { run: last?.n ?? 1, plat: last?.plat ?? 'web', step: 1, flow },
  }
}

/**
 * The view the address names: `#map`, and for a picture of one view (`trazo shot`) a few options
 * after `?`: `#map?whole` (`&all`: fitted to every screen), `#map?flow=<flow>`, `#screen?screen=<target/screen>`.
 */
function fromAddress(): Partial<AppState> {
  const [name = '', query = ''] = location.hash.slice(1).split('?')
  const view = VIEWS.includes(name as View) ? (name as View) : (M.start ?? 'overview')
  const q = new URLSearchParams(query)
  const out: Partial<AppState> = { view }
  const flow = q.get('flow')
  if (flow && FLOWS.some((f) => f.id === flow)) out.flow = flow
  // With `startView: map` the map opens whole, also from a `#map` link: a flow strip shows one flow, which can be
  // empty. A link that names a flow opens it.
  else if (view === 'map' && M.start === 'map') {
    out.mapWhole = true
    out.mapAll = true
  }
  if (q.has('whole')) out.mapWhole = true
  if (q.has('all')) {
    out.mapAll = true
    out.mapBare = true
  }
  const screen = q.get('screen')
  if (screen && SC[screen]) out.screen = screen
  return out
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
  const [s, setS] = useState<AppState>(() => ({ ...initial(), ...fromAddress() }))
  const [help, setHelp] = useState(false)
  const [ask, setAsk] = useState<LabelAsk | null>(null)
  const busy = useRef(false)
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
  /** Writes through the server, then reads the model again so every view shows the decision. */
  const write = useCallback(
    async (f: () => Promise<void>): Promise<boolean> => {
      busy.current = true
      try {
        await f()
        await loadModel()
        set((p) => ({ ver: p.ver + 1 }))
        return true
      } catch (e) {
        notify('Not saved', e instanceof Error ? e.message : String(e), 'danger')
        // Nothing was written (one transaction); show what the store holds now anyway.
        await loadModel().catch(() => {})
        set((p) => ({ ver: p.ver + 1 }))
        return false
      } finally {
        busy.current = false
      }
    },
    [set, notify],
  )
  const saveLabel = useCallback(
    (a: LabelAsk) => {
      const reason = a.reason.trim()
      if (!reason || busy.current) return
      void write(() =>
        post('label', {
          screen: a.c.screen,
          profile: a.c.prof,
          from: a.c.raw.from,
          to: a.c.raw.to,
          verdict: a.verdict,
          reason,
        }),
      ).then((ok) => {
        if (!ok) return
        setAsk(null)
        notify(`Labeled ${a.c.screen} ${a.verdict}`, reason)
      })
    },
    [write, notify],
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
      accept: (c) => {
        if (!canAccept(c) || busy.current) return
        // One request for every part: the server writes them in one transaction.
        void write(() => post('accept', { run: runId(c.run), parts: acceptTargets(c) })).then(
          (ok) => {
            if (ok)
              notify(
                `✓ Accepted ${c.screen}`,
                `Its capture from run ${c.run} is now the one new runs are compared with`,
                'success',
              )
          },
        )
      },
      unaccept: (c) => {
        if (M.readOnly || !isPartlyAccepted(c) || busy.current) return
        void write(() => post('unaccept', { run: runId(c.run), parts: acceptTargets(c) })).then(
          (ok) => {
            if (ok) notify('Undone', `${c.screen} is back to its earlier accepted capture`)
          },
        )
      },
      askLabel: (c, verdict) => {
        if (M.readOnly || c.kind === 'masked') return
        setAsk({ c, verdict: verdict ?? c.label ?? 'bug', reason: '' })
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
    [s, set, go, notify, write],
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
          if (c && k === 'a' && canAccept(c) && !isAccepted(c)) {
            ctx.accept(c)
            if (st.rf.status !== 'open') set({ rsel: clamp(st.rsel + 1, 0, L.length - 1) })
          }
          if (c && k === 'x') {
            e.preventDefault()
            ctx.askLabel(c, 'bug')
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
          <div className="logo" aria-hidden="true" />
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
          {M.redacted && (
            <Chip
              size="sm"
              variant="soft"
              title="Some text on some screens is hidden in this export: the black boxes and █ marks"
            >
              Redacted
            </Chip>
          )}
          {M.since && (
            <Chip
              size="sm"
              variant="soft"
              title={`Runs before ${M.since.run ? `run ${M.since.run}` : new Date(M.since.at).toLocaleString()} are left out of this export`}
            >
              Runs since {new Date(M.since.at).toLocaleDateString()}
            </Chip>
          )}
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
              aria-label="Help"
              onPress={() => setHelp(true)}
            >
              ?
            </Button>
            <Tooltip.Content>Help: what the map shows, and the keys</Tooltip.Content>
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
              <Modal.Heading>Help</Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              <h3 className="help-h">What the map shows</h3>
              <ul className="help-legend">
                <li>
                  <KindIcon kind="app" />
                  <span>
                    <b>A screen of the app</b>, on a phone or in the browser, with its capture.
                  </span>
                </li>
                <li>
                  <KindIcon kind="site" />
                  <span>
                    <b>A screen of a site</b>, such as a back office, with its capture.
                  </span>
                </li>
                <li>
                  <span className="help-bolt">
                    <KindIcon kind="backend" />
                  </span>
                  <span>
                    <b>A step without a screen</b>: the flow asks the test server for something
                    (clear the data, create a person, open a session, read a message the system
                    sent). It sits on the arrow between the two screens it runs between, only in a
                    flow's view. Tap it to see the step, what it is for, the request and how long it
                    took.
                  </span>
                </li>
                <li>
                  <span className="help-sys">
                    <KindIcon kind="site" />
                  </span>
                  <span>
                    <b>The flow moves to another system</b> on that arrow: from the phone to a site,
                    or back (the icon is where it goes).
                  </span>
                </li>
                <li>
                  <span className="help-num">3</span>
                  <span>
                    <b>The step's number</b> in the flow.
                  </span>
                </li>
              </ul>
              <h3 className="help-h">Keyboard</h3>
              <div className="kv" style={{ gridTemplateColumns: 'auto 1fr', rowGap: 8 }}>
                {(
                  [
                    [
                      'Review',
                      <>
                        <K>J</K> <K>K</K> next / previous · <K>A</K> accept · <K>X</K> label bug ·{' '}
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
      <Modal.Backdrop isOpen={!!ask} onOpenChange={(o) => !o && setAsk(null)}>
        <Modal.Container>
          <Modal.Dialog className="sm:max-w-[480px]">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Heading>Label this change</Modal.Heading>
            </Modal.Header>
            {ask && (
              <Modal.Body>
                <p className="muted" style={{ fontSize: 13, margin: '0 0 12px' }}>
                  <span className="mono">{ask.c.screen}</span> · run {ask.c.prev} → {ask.c.run} ·{' '}
                  {profWord(ask.c.prof)}
                </p>
                <ToggleButtonGroup
                  aria-label="Verdict"
                  size="sm"
                  selectionMode="single"
                  disallowEmptySelection
                  selectedKeys={[ask.verdict]}
                  onSelectionChange={(k) => {
                    const v = [...k][0]
                    if (v === 'bug' || v === 'intended') setAsk({ ...ask, verdict: v })
                  }}
                >
                  <ToggleButton id="intended">Intended</ToggleButton>
                  <ToggleButton id="bug">
                    <ToggleButtonGroup.Separator />
                    Bug
                  </ToggleButton>
                </ToggleButtonGroup>
                <TextField
                  className="mt-3"
                  value={ask.reason}
                  onChange={(v) => setAsk({ ...ask, reason: v })}
                  isRequired
                  autoFocus
                >
                  <Label>Why</Label>
                  <TextArea rows={3} placeholder="What a person reading the history should know" />
                </TextField>
              </Modal.Body>
            )}
            <Modal.Footer>
              <Button variant="secondary" onPress={() => setAsk(null)}>
                Cancel
              </Button>
              <Button
                isDisabled={!ask?.reason.trim()}
                onPress={() => {
                  if (ask) saveLabel(ask)
                }}
              >
                Save label
              </Button>
            </Modal.Footer>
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
