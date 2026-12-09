import { type ReactNode, useRef } from 'react'
import { Button, Card, Disclosure, Label, ListBox, Select, Slider, Tabs } from '@heroui/react'
import {
  CHANGES,
  PROFILES,
  PROF_KEYS,
  SC,
  SCREEN_NAMES,
  capAt,
  changeFor,
  clamp,
  commitsBetween,
  flowsThrough,
  isAccepted,
  isAcceptedImage,
  acceptedFrom,
  isSite,
  landmarkText,
  landmarksFor,
  profFor,
  runNo,
  sizeOf,
  type Change,
} from '../data'
import { capturesOf } from '../../src/model/query.ts'
import { M } from '../data'
import { Ghost, Shot } from '../shots'
import { useApp, type DiffMode } from '../state'
import { Decide, KindBadge, LabelPill, PICON, profWord, SysIcon, sysLabel } from '../ui'
import { CommitList } from './shared'

const MODES: [DiffMode, string][] = [
  ['side', 'Side by side'],
  ['swipe', 'Swipe'],
  ['fade', 'Fade'],
  ['highlight', 'Highlight'],
]

/* the screens that came before this one: itself, or the screens a rename, merge or split replaced */
function beforeOf(n: string, chs: Change[]): string[] {
  const c = chs.find((x) => x.screen === n && ['renamed', 'merge'].includes(x.kind))
  if (c?.kind === 'renamed' && c.from) return [c.from]
  if (c?.kind === 'merge') return c.sources ?? []
  const sp = chs.find((x) => x.kind === 'split' && x.parts?.includes(n))
  if (sp?.source) return [sp.source]
  return [n]
}

export function ScreenView() {
  const app = useApp()
  const { s, set } = app
  const n = s.screen
  const { from, to, prof: pk } = s
  const sc = SC[n]
  const ovl = useRef<HTMLDivElement>(null)
  const drag = useRef(false)
  if (!sc)
    return (
      <div className="pad">
        <div className="empty">No screen is named {n || 'here'} yet.</div>
      </div>
    )
  const site = isSite(n)
  const chs = changeFor(n, from, to, pk)
  const bNames = beforeOf(n, chs)
  const bName = bNames[0] ?? n
  const before = capAt(bName, from, pk)
  const after = capAt(n, to, pk)
  const size = sizeOf(n, pk)
  const phone = size[1] > size[0]
  const canOverlay = !!before && !!after && bNames.length === 1
  const mode: DiffMode = !canOverlay && (s.mode === 'swipe' || s.mode === 'fade') ? 'side' : s.mode
  const W = phone ? 280 : mode === 'side' ? 420 : 640
  const H = Math.round((W * size[1]) / size[0])
  // Only the highlight of exactly the two captures shown; a wider pair has none of its own.
  const hl = chs.find(
    (c) =>
      c.screen === n && c.raw.highlight && c.raw.from === before?.run && c.raw.to === after?.run,
  )?.raw.highlight
  const img = (hash: string, alt: string, w = W) => (
    <Shot hash={hash} size={size} width={w} full alt={alt} />
  )
  const ghost = (t: ReactNode) => (
    <Ghost w={W} h={H}>
      {t}
    </Ghost>
  )
  const beforeEl =
    bNames.length > 1 ? (
      <div style={{ display: 'flex', gap: 6 }}>
        {bNames.map((x) => {
          const c = capAt(x, from, pk)
          return c ? (
            <Shot key={x} hash={c.image} size={size} width={(W / bNames.length) * 0.96} alt={x} />
          ) : null
        })}
      </div>
    ) : before ? (
      img(before.image, `${bName}, run ${runNo(before.run)}`)
    ) : (
      ghost(`no capture at run ${from}`)
    )
  const afterEl = after
    ? img(after.image, `${n}, run ${runNo(after.run)}`)
    : ghost(`no capture at run ${to}`)
  const runOf = (c: typeof before) => (c ? runNo(c.run) : null)
  const capB = runOf(before)
  const capA = runOf(after)

  const setSwipe = (v: number) => set({ swipe: clamp(Math.round(v), 0, 100) })
  const atX = (x: number) => {
    const r = ovl.current?.getBoundingClientRect()
    if (r) setSwipe(((x - r.left) / r.width) * 100)
  }

  let stage: ReactNode
  if (mode === 'side')
    stage = (
      <>
        <div>
          <div className="cap2">
            Before · run {capB ?? from}
            {bName !== n ? ` · ${bNames.join(', ')}` : ''}
          </div>
          {beforeEl}
        </div>
        <div>
          <div className="cap2">After · run {capA ?? to}</div>
          {afterEl}
        </div>
      </>
    )
  else if (mode === 'highlight')
    stage = (
      <div>
        <div className="cap2">Run {capA ?? to} · changed areas</div>
        {hl ? img(hl, `${n}, changed areas`) : after ? afterEl : ghost(`no capture at run ${to}`)}
      </div>
    )
  else
    stage = (
      <div>
        <div className="cap2">
          {mode === 'swipe' ? `◀ run ${capB} · run ${capA} ▶` : `run ${capB} ⟷ run ${capA}`}
        </div>
        <div
          className="ovl"
          ref={ovl}
          style={{ width: W, height: H }}
          onPointerDown={(e) => {
            if (mode !== 'swipe') return
            drag.current = true
            ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
            atX(e.clientX)
          }}
          onPointerMove={(e) => {
            if (drag.current) atX(e.clientX)
          }}
          onPointerUp={() => {
            drag.current = false
          }}
        >
          <div className="lay">{before && img(before.image, `${bName}, before`)}</div>
          <div
            className="lay"
            style={
              mode === 'swipe'
                ? { clipPath: `inset(0 0 0 ${s.swipe}%)` }
                : { opacity: s.fade / 100 }
            }
          >
            {after && img(after.image, `${n}, after`)}
          </div>
          {mode === 'swipe' && (
            <div
              className="swh"
              style={{ left: `${s.swipe}%` }}
              role="slider"
              aria-label="Swipe position"
              aria-valuenow={s.swipe}
              aria-valuemin={0}
              aria-valuemax={100}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') setSwipe(s.swipe - 5)
                if (e.key === 'ArrowRight') setSwipe(s.swipe + 5)
              }}
            />
          )}
        </div>
      </div>
    )

  const real = chs.filter((c) => c.kind !== 'masked')
  const top = chs
    .slice()
    .sort(
      (a, b) =>
        (b.label === 'bug' ? 1 : 0) - (a.label === 'bug' ? 1 : 0) ||
        (a.kind === 'masked' ? 1 : 0) - (b.kind === 'masked' ? 1 : 0),
    )[0]
  const flows = flowsThrough(n, to, pk)
  const commits = commitsBetween(from, to)
  const pkn = profFor(n, pk)
  const marks = site ? null : landmarksFor(n, pkn)
  /* one capture per run: the run's last, the one the map and the diff show */
  const history = capturesOf(M, n, pkn).filter((c, i, all) => all[i + 1]?.run !== c.run)
  const profs = site ? [] : PROF_KEYS.filter((p) => sc.profiles.includes(p))

  return (
    <div className="pad">
      <div className="sd-head">
        <div style={{ minWidth: 0 }}>
          <Button
            size="sm"
            variant="secondary"
            onPress={() => app.go('map')}
            style={{ marginBottom: 8 }}
          >
            ← Map
          </Button>
          <div className="row" style={{ gap: 10 }}>
            <h1 className="h1 mono" style={{ fontSize: 19, overflowWrap: 'anywhere' }}>
              {n}
            </h1>
            <SysIcon s={sc.t} size={16} title={sysLabel(sc.t)} />
            {top && <KindBadge k={top.kind} />}
            {top && <LabelPill c={top} />}
          </div>
          <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
            {profWord(pkn)} · captured in {history.length} run{history.length === 1 ? '' : 's'}
          </div>
        </div>
        <Select
          aria-label="Screen"
          value={n}
          onChange={(v) => {
            if (typeof v === 'string') app.openScreen(v)
          }}
          className="w-[260px] max-w-full"
        >
          <Label>Screen</Label>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {SCREEN_NAMES.map((k) => (
                <ListBox.Item key={k} id={k} textValue={k}>
                  <span className="mono">{k}</span>
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
      </div>
      <div className="sd-grid">
        <Card className="viewer gap-0">
          <div className="vbar">
            <Tabs selectedKey={mode} onSelectionChange={(k) => set({ mode: k as DiffMode })}>
              <Tabs.ListContainer>
                <Tabs.List aria-label="Diff mode">
                  {MODES.map(([m, l]) => (
                    <Tabs.Tab
                      key={m}
                      id={m}
                      className="whitespace-nowrap shrink-0"
                      isDisabled={!canOverlay && (m === 'swipe' || m === 'fade')}
                    >
                      {l}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  ))}
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>
            <span style={{ flex: 1 }} />
            {(mode === 'swipe' || mode === 'fade') && (
              <Slider
                aria-label={mode === 'swipe' ? 'Swipe' : 'Fade'}
                className="w-[180px]"
                minValue={0}
                maxValue={100}
                value={mode === 'swipe' ? s.swipe : s.fade}
                onChange={(v) => {
                  const x = Array.isArray(v) ? (v[0] as number) : v
                  set(mode === 'swipe' ? { swipe: x } : { fade: x })
                }}
              >
                <Slider.Track>
                  <Slider.Fill />
                  <Slider.Thumb />
                </Slider.Track>
              </Slider>
            )}
          </div>
          <div className="stage">{stage}</div>
          <div className="hlinfo">
            {real.length ? (
              <span>
                {real.length} change{real.length === 1 ? '' : 's'} between run {from} and run {to}
              </span>
            ) : (
              <span>
                No changes between run {from} and run {to} on {profWord(pkn)}.
              </span>
            )}
          </div>
        </Card>
        <div className="grid" style={{ alignContent: 'start' }}>
          <div className="panel">
            <div className="ph">
              <h2 className="h2">What changed</h2>
            </div>
            {chs.length ? (
              <div className="decs">
                {chs.map((c) => (
                  <div key={c.id} className="dec">
                    <div className="row" style={{ gap: 6 }}>
                      <KindBadge k={c.kind} />
                      <LabelPill c={c} />
                      <span className="faint" style={{ fontSize: 12 }}>
                        run {c.prev} → {c.run}
                      </span>
                    </div>
                    <ul className="sents">
                      {(c.sentences.length ? c.sentences : [c.reason]).map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                    {c.label && (
                      <div className="agentnote">
                        <span className={c.labelBy === 'person' ? 'av hu' : 'av'}>
                          {c.labelBy === 'person' ? 'P' : 'AI'}
                        </span>
                        <div>
                          {c.labelBy === 'person' ? 'A person' : 'An agent'} labeled it {c.label}
                          {c.labelReason ? ` · ${c.labelReason}` : ''}
                        </div>
                      </div>
                    )}
                    {isAccepted(c) && (
                      <div className="agentnote">
                        <span className="av hu">P</span>
                        <div>A person accepted its capture from run {c.run}.</div>
                      </div>
                    )}
                    <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                      <Decide c={c} />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty">
                Nothing changed here between run {from} and run {to}.
              </div>
            )}
          </div>
          <div className="panel">
            <div className="ph">
              <h2 className="h2">Flows through this screen</h2>
            </div>
            <div
              style={{
                padding: '10px 16px 14px',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              {flows.length ? (
                flows.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className="fli"
                    title={f.id}
                    style={{ padding: '4px 6px' }}
                    onClick={() => {
                      set({ flow: f.id, cat: null, mapWhole: false })
                      app.go('map')
                    }}
                  >
                    <span className="t1" style={{ fontSize: 13 }}>
                      {f.title}
                    </span>
                  </button>
                ))
              ) : (
                <span className="faint">No flow reaches it at run {to}.</span>
              )}
            </div>
          </div>
          {!site && (
            <div className="panel">
              <div className="ph">
                <h2 className="h2">Landmarks</h2>
                <span className="faint" style={{ fontSize: 12 }}>
                  what tells the run it reached this screen
                </span>
              </div>
              <div style={{ padding: '10px 16px 14px', fontSize: 13 }}>
                {marks?.flow && (
                  <>
                    <div className="faint" style={{ marginBottom: 6 }}>
                      Listed in flow {marks.flow.flow}
                      {marks.flow.others > 0
                        ? ` (and ${marks.flow.others} other flow${marks.flow.others === 1 ? '' : 's'})`
                        : ''}
                      .
                    </div>
                    <ul style={{ margin: '0 0 10px', paddingLeft: 18 }}>
                      {marks.flow.items.map((l) => (
                        <li key={landmarkText(l)}>{landmarkText(l)}</li>
                      ))}
                    </ul>
                  </>
                )}
                {marks?.accepted ? (
                  <>
                    <div className="faint" style={{ marginBottom: 6 }}>
                      {marks.flow ? 'Steps that list none use those of' : 'Taken from'} the capture
                      accepted{marks.accepted.run ? ` in run ${marks.accepted.run}` : ''} on{' '}
                      {profWord(pkn)}.
                    </div>
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {marks.accepted.items.map((l) => (
                        <li key={landmarkText(l)}>{landmarkText(l)}</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <span className="faint">
                    {marks?.flow
                      ? `Steps that list none use none: no accepted capture on ${profWord(pkn)} keeps any.`
                      : `None: no flow lists any, and no accepted capture on ${profWord(pkn)} keeps any.`}
                  </span>
                )}
              </div>
            </div>
          )}
          <Disclosure className="panel">
            <Disclosure.Heading>
              <Button slot="trigger" variant="ghost" className="ph-trigger">
                <span className="h2">Commits</span>
                <span className="faint" style={{ fontSize: 12, fontWeight: 400 }}>
                  {commits.length} · runs {from + 1}–{to}
                </span>
                <span className="grow" />
                <Disclosure.Indicator />
              </Button>
            </Disclosure.Heading>
            <Disclosure.Content>
              <Disclosure.Body>
                <div style={{ padding: '0 16px 12px' }}>
                  <CommitList from={from} to={to} />
                </div>
              </Disclosure.Body>
            </Disclosure.Content>
          </Disclosure>
        </div>
      </div>
      {profs.length > 1 && (
        <div className="panel" style={{ marginTop: 16 }}>
          <div className="ph">
            <h2 className="h2">Profiles</h2>
            <span className="faint" style={{ fontSize: 12 }}>
              red dot: changed in this range
            </span>
          </div>
          <div className="pstrip">
            {profs.map((p) => {
              const has = changeFor(n, from, to, p).some((c) => c.kind !== 'masked')
              const c = capAt(n, to, p)
              const sz = PROFILES[p]?.size ?? size
              const w = sz[0] > sz[1] ? 150 : 70
              return (
                <button
                  type="button"
                  key={p}
                  className="pi"
                  data-on={p === pk}
                  aria-label={`Show ${profWord(p)}`}
                  title={profWord(p)}
                  onClick={() => set({ prof: p })}
                >
                  {c ? (
                    <Shot hash={c.image} size={sz} width={w} alt={`${n} on ${profWord(p)}`} />
                  ) : (
                    <Ghost w={w} h={(w * sz[1]) / sz[0]}>
                      —
                    </Ghost>
                  )}
                  <span className="pl">
                    {has && <span className="dotr d-fail" />}
                    <span className="prof-ico" style={{ display: 'inline-flex' }}>
                      {PICON[PROFILES[p]?.icon ?? 'phone']}
                    </span>
                    {PROFILES[p]?.label}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
      <div className="panel" style={{ marginTop: 16 }}>
        <div className="ph">
          <h2 className="h2">History</h2>
          <span className="faint" style={{ fontSize: 12 }}>
            one capture per run on {profWord(pkn)} · ✓ accepted · click one to compare it with the
            one before
          </span>
        </div>
        <div className="film">
          {history.map((h, i) => {
            const r = runNo(h.run)
            const prev = history[i - 1]
            const c = CHANGES.find(
              (x) => x.run === r && x.kind !== 'masked' && x.prof === pkn && x.screen === n,
            )
            return (
              <button
                type="button"
                key={h.run}
                className="fi"
                data-on={r === to}
                aria-label={`Run ${r}`}
                onClick={() => {
                  if (!prev) {
                    app.notify(`Run ${r} is its first capture`, 'Nothing to compare it with')
                    return
                  }
                  app.setCompare(runNo(prev.run), r)
                }}
              >
                {c && <span className="cd" style={{ background: `var(--${c.kind})` }} />}
                <Shot hash={h.image} size={size} width={phone ? 58 : 130} alt={`${n}, run ${r}`} />
                <span className="rl">
                  run {r}
                  {isAcceptedImage(n, pkn, h.image) && (
                    <span
                      title={`A person accepted this look${
                        acceptedFrom(n, pkn, h.image).length
                          ? ` from run ${acceptedFrom(n, pkn, h.image).join(', ')}`
                          : ''
                      }`}
                    >
                      {' '}
                      ✓
                    </span>
                  )}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
