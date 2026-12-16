import { Button, Card, Table } from '@heroui/react'
import {
  CHANGES,
  FLOWS,
  KINDS,
  RUNS,
  SCREEN_NAMES,
  changesBetween,
  commitsBetween,
  exists,
  isAccepted,
  isOpen,
  flowResult,
  lastRunOf,
  type Kind,
  type Plat,
} from '../data'
import { useApp } from '../state'
import { Decide, FlowTitle, KindBadge, LabelPill, ProfIcons, sysLabel, SysIcon } from '../ui'
import { CommitList, triFor } from './shared'

export function Overview() {
  const app = useApp()
  const { s } = app
  const { from, to } = s,
    run = RUNS[to - 1]
  const ch = changesBetween(from, to, 'any')
  const cnt = (k: Kind) => ch.filter((c) => c.kind === k).length
  const nTo = SCREEN_NAMES.filter((n) => exists(n, to, s.prof)).length,
    nFrom = SCREEN_NAMES.filter((n) => exists(n, from, s.prof)).length
  /* each flow's latest run on a platform at or before run `to`: runs often hold only some flows */
  const runOf = (flow: string, p: Plat) => {
    for (let n = lastRunOf(p, to); n > 0; n = lastRunOf(p, n - 1))
      if (flowResult(flow, n).r !== 'skip') return n
    return 0
  }
  const resultOn = (flow: string, p: Plat) => {
    const n = runOf(flow, p)
    return n ? flowResult(flow, n) : { r: 'skip' as const, word: '', s: '', note: '' }
  }
  let pass = 0,
    warn = 0,
    fail = 0,
    total = 0
  FLOWS.forEach((f) =>
    (['ios', 'android', 'web'] as Plat[]).forEach((p) => {
      const r = resultOn(f.id, p).r
      if (r === 'skip') return
      total++
      if (r === 'pass') pass++
      else if (r === 'warn') warn++
      else fail++
    }),
  )
  const open = ch.filter(isOpen)
  const bugs = ch.filter((c) => c.label === 'bug' && !isAccepted(c)).length
  const d = nTo - nFrom
  const KP: [string, React.ReactNode, string, string][] = [
    ['Changed', cnt('changed'), 'visual changes', 'var(--changed)'],
    [
      'New / gone',
      <>
        {cnt('new')}
        <span className="faint" style={{ fontSize: 18 }}>
          {' '}
          /{' '}
        </span>
        {cnt('gone')}
      </>,
      'screens first seen / not reached',
      'var(--new)',
    ],
    [
      'Merge · split · rename',
      cnt('merge') + cnt('split') + cnt('renamed'),
      'possible, a person confirms',
      'var(--merge)',
    ],
    ['Needs review', open.length, `${bugs} labeled bug`, 'var(--gone)'],
  ]
  const commits = commitsBetween(from, to)
  const sorted = ch
    .slice()
    .sort((a, b) => (b.label === 'bug' ? 1 : 0) - (a.label === 'bug' ? 1 : 0))
  return (
    <div className="pad">
      <div className="hero">
        <div>
          <h1 className="h1">
            Run {to}{' '}
            <span className="faint" style={{ fontWeight: 500 }}>
              compared with run {from}
            </span>
          </h1>
          <div
            className="sub"
            title={Object.entries(run.sha)
              .map(([k, v]) => `${k}@${v}`)
              .join(' · ')}
          >
            {run.date} · {nTo} screens ({d > 0 ? `+${d}` : d === 0 ? '±0' : d}) · {pass} of {total}{' '}
            flow runs passed{warn + fail ? ` · ${warn} interrupted, ${fail} failed` : ''}
          </div>
        </div>
        <div className="row">
          <Button variant="ghost" onPress={() => app.go('review')}>
            Review queue
          </Button>
          <Button onPress={() => app.go('map')}>Open the map</Button>
        </div>
      </div>
      <div className="kpis">
        {KP.map((k) => (
          <Card key={k[0]} className="kpi p-4">
            <div className="l">
              <i style={{ background: k[3] }} />
              {k[0]}
            </div>
            <div className="n">{k[1]}</div>
            <div className="s">{k[2]}</div>
          </Card>
        ))}
      </div>
      <div className="ov-grid">
        <div className="grid">
          <div className="panel">
            <div className="ph">
              <h2 className="h2">Needs review</h2>
            </div>
            {sorted.length ? (
              sorted.map((c) => {
                const t = triFor(c, 96, s.prof)
                return (
                  <div className="rq" key={c.id}>
                    <div className="tri">
                      <div>
                        {t.before}
                        <div className="cap">{c.raw.sinceAccepted ? 'accepted' : 'before'}</div>
                      </div>
                      <div>
                        {t.after}
                        <div className="cap">after</div>
                      </div>
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="nm linkish"
                          title="Open the screen"
                          onClick={() => app.openChange(c)}
                        >
                          {c.screen}
                        </button>
                        <ProfIcons c={c} extra={c.px != null ? `${c.px}% of pixels` : undefined} />
                        <KindBadge k={c.kind} />
                        <LabelPill c={c} />
                      </div>
                      <div className="reason">{c.reason}</div>
                    </div>
                    <div className="acts">
                      <Decide
                        c={c}
                        variant="secondary"
                        extra={[
                          { id: 'open', text: 'Open the screen', run: () => app.openChange(c) },
                        ]}
                      />
                    </div>
                  </div>
                )
              })
            ) : (
              <div className="empty">
                No changes between run {from} and run {to}.
              </div>
            )}
          </div>
          <div className="panel">
            <div className="ph">
              <h2 className="h2">Flows × platforms</h2>
              <span className="grow" />
              <span className="legend">
                <span>
                  <span className="dotr d-pass" />
                  pass
                </span>
                <span>
                  <span className="dotr d-warn" />
                  interrupted
                </span>
                <span>
                  <span className="dotr d-fail" />
                  failed
                </span>
              </span>
            </div>
            <Table variant="secondary" className="rounded-none">
              <Table.ScrollContainer>
                <Table.Content aria-label="Flow results per platform" className="min-w-[560px]">
                  <Table.Header>
                    <Table.Column isRowHeader>Flow</Table.Column>
                    <Table.Column>Systems</Table.Column>
                    <Table.Column>iOS</Table.Column>
                    <Table.Column>Android</Table.Column>
                    <Table.Column>Web</Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {FLOWS.map((f) => (
                      <Table.Row key={f.id} id={f.id}>
                        <Table.Cell>
                          <FlowTitle f={f} size="sm" />
                        </Table.Cell>
                        <Table.Cell>
                          <span className="sysrow">
                            {f.t.map((t) => (
                              <SysIcon key={t} s={t} size={14} title={sysLabel(t)} />
                            ))}
                          </span>
                        </Table.Cell>
                        {(['ios', 'android', 'web'] as Plat[]).map((p) => {
                          const r = resultOn(f.id, p)
                          return (
                            <Table.Cell key={p}>
                              {r.r === 'skip' ? (
                                <span className="faint">—</span>
                              ) : (
                                <button
                                  type="button"
                                  className="cellbtn"
                                  title={`Run ${runOf(f.id, p)} · ${r.word}${r.note ? ` · ${r.note}` : ''}`}
                                  onClick={() => {
                                    app.set({
                                      runs: { run: runOf(f.id, p), plat: p, flow: f.id, step: 1 },
                                    })
                                    app.go('runs')
                                  }}
                                >
                                  <span className={`dotr d-${r.r}`} />
                                  {r.s}
                                </button>
                              )}
                            </Table.Cell>
                          )
                        })}
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Content>
              </Table.ScrollContainer>
            </Table>
          </div>
        </div>
        <div className="grid" style={{ alignContent: 'start' }}>
          <div className="panel">
            <div className="ph">
              <h2 className="h2">Changes per run</h2>
              <span className="grow" />
              <span className="faint" style={{ fontSize: 12 }}>
                shaded: run {from} → {to}
              </span>
            </div>
            <div className="chart" style={{ padding: '12px 16px 8px' }}>
              <ChangeChart from={from} to={to} />
            </div>
            <div className="legend" style={{ padding: '0 16px 14px' }}>
              {(['changed', 'new', 'gone', 'merge', 'split', 'renamed'] as Kind[]).map((k) => (
                <span key={k}>
                  <i style={{ color: `var(--${k})`, background: `var(--${k})` }} />
                  {KINDS[k]}
                </span>
              ))}
              <span>
                <span className="dotr d-fail" />
                labeled bug
              </span>
            </div>
          </div>
          <div className="panel">
            <div className="ph">
              <h2 className="h2">What landed</h2>
              <span className="faint" style={{ fontSize: 12 }}>
                {commits.length} commits · {runSpan(from, to)}
              </span>
            </div>
            <div style={{ padding: '6px 16px 12px' }}>
              <CommitList from={from} to={to} />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/* The runs whose commits "What landed" lists: those after `from` up to `to`. One run (two neighbors, or a
   store with a single run, where `from` is `to`) reads "run N", never "runs 2–1" or "runs 6–6". */
function runSpan(from: number, to: number): string {
  const first = Math.min(from + 1, to)
  return first === to ? `run ${to}` : `runs ${first}–${to}`
}

/* A round step for an axis: 1, 2 or 5 times a power of ten, at least `raw`. */
function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)))
  const f = raw / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p
}

/* Changes per run, stacked by kind. Built for any number of runs: about four round steps on the count axis,
   a run label every so many runs so they never touch, and bars as wide as their slot allows (a hairline gap
   between neighbours once there are many). */
function ChangeChart({ from, to }: { from: number; to: number }) {
  const W = 560,
    H = 210,
    L = 30,
    B = 26,
    T = 14,
    kinds: Kind[] = ['changed', 'new', 'gone', 'merge', 'split', 'renamed'],
    runs = RUNS.slice(1).map((r) => r.n)
  const per = runs.map((r) =>
    kinds.map((k) => CHANGES.filter((c) => c.run === r && c.kind === k).length),
  )
  const most = Math.max(4, ...per.map((a) => a.reduce((x, y) => x + y, 0)))
  const yStep = Math.max(1, niceStep(most / 4)),
    top = Math.ceil(most / yStep) * yStep,
    ticks = Array.from({ length: top / yStep + 1 }, (_, i) => i * yStep)
  const step = (W - L - 10) / Math.max(1, runs.length),
    gap = step >= 16 ? 8 : step >= 4 ? Math.max(1, step * 0.3) : Math.min(0.6, step * 0.3),
    bw = Math.max(0.6, Math.min(36, step - gap)),
    rx = bw >= 6 ? 3 : 0,
    seg = bw >= 6 ? 2 : 0.8, // the surface gap between stacked kinds
    every = runs.length > 9 ? niceStep(Math.ceil(30 / step)) : 1, // a label every `every` runs, ≥ 30 apart
    y = (v: number) => H - B - (v / top) * (H - B - T)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Changes per run, stacked by kind">
      {ticks.map((v) => (
        <g key={v}>
          <line className="gl" x1={L} x2={W - 6} y1={y(v)} y2={y(v)} />
          <text className="ax" x={L - 8} y={y(v) + 3.5} textAnchor="end">
            {v}
          </text>
        </g>
      ))}
      {runs.map((r, i) => {
        const x = L + i * step + (step - bw) / 2
        let acc = 0
        const bars = per[i].map((v, k) => {
          if (!v) return null
          const y0 = y(acc),
            y1 = y(acc + v)
          acc += v
          return (
            <rect
              key={k}
              x={x}
              y={y1 + seg / 2}
              width={bw}
              height={Math.max(0.6, y0 - y1 - seg)}
              rx={rx}
              style={{ fill: `var(--${kinds[k]})` }}
            >
              <title>{`run ${r}: ${v} ${KINDS[kinds[k]]}`}</title>
            </rect>
          )
        })
        const shaded = r > from && r <= to
        return (
          <g key={r}>
            {shaded && (
              <rect
                x={L + i * step + Math.min(3, step * 0.15)}
                y={T - 6}
                width={Math.max(1.5, step - 2 * Math.min(3, step * 0.15))}
                height={H - B - T + 6}
                rx={Math.min(6, step / 2)}
                style={{ fill: 'var(--accent-soft)' }}
              />
            )}
            {bars}
            {CHANGES.some((c) => c.run === r && c.label === 'bug') && (
              <circle
                cx={x + bw / 2}
                cy={y(acc) - 7}
                r={Math.max(2, Math.min(4, bw / 2 + 1))}
                style={{ fill: 'var(--gone)' }}
              />
            )}
            {(every === 1 || r % every === 0) && (
              <text className="ax" x={x + bw / 2} y={H - 8} textAnchor="middle">
                {runs.length > 9 ? r : `run ${r}`}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}
