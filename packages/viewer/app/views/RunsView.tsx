import { Table } from '@heroui/react'
import { FLOWS, M, RUNS, SC, flowById, flowResult, platWord, sizeOf, type Plat } from '../data'
import { Shot } from '../shots'
import { useApp } from '../state'
import { FlowTitle, PICON, ProfIcon, StatusBadge, SysIcon, sysLabel } from '../ui'

const PLAT_ICON: Record<Plat, string> = { ios: 'phone', android: 'android', web: 'web' }
const STEP_WORD: Record<string, string> = { ok: 'ok', failed: 'failed', 'not-run': 'not run' }
const stepTime = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`)

export function RunsView() {
  const app = useApp()
  const { s, set } = app
  const runNo = Math.min(Math.max(1, s.runs.run), RUNS.length)
  const R0 = RUNS[runNo - 1]
  const setRuns = (p: Partial<typeof s.runs>) => set({ runs: { ...s.runs, ...p } })
  if (!R0)
    return (
      <div className="pad">
        <div className="empty">No runs yet: `trazo run` records one.</div>
      </div>
    )
  const flows = R0.flows.map((f) => ({ f: flowById(f.name), r: flowResult(f.name, runNo) }))
  const showFlow = flows.some((x) => x.f.id === s.runs.flow) ? s.runs.flow : (flows[0]?.f.id ?? '')
  const f = flowById(showFlow)
  const visit = M.visits.find((v) => v.run === R0.id && v.flow === showFlow)
  /* a step's screen opens compared with the run before on the same profile */
  const openStep = (screen: string) => {
    const before = RUNS.filter((r) => r.n < runNo && r.prof === R0.prof).at(-1)?.n
    if (runNo > 1)
      set({ from: before ?? runNo - 1, to: runNo, ...(R0.prof ? { prof: R0.prof } : {}) })
    app.openScreen(screen)
  }

  return (
    <div className="pad">
      <div className="hero">
        <div>
          <h1 className="h1">Runs</h1>
          <div className="sub">
            {RUNS.length} runs. A run plays flows on one platform; sites run with it.
          </div>
        </div>
      </div>
      <div className="runs-grid">
        <div className="panel">
          <div className="ph">
            <h2 className="h2">Runs</h2>
          </div>
          <Table variant="secondary" className="rounded-none">
            <Table.ScrollContainer>
              <Table.Content
                aria-label="Runs"
                selectionMode="single"
                selectedKeys={new Set([String(runNo)])}
                disallowEmptySelection
                onSelectionChange={(keys) => {
                  if (keys === 'all') return
                  const k = Number([...keys][0])
                  const r = RUNS[k - 1]
                  if (r) setRuns({ run: k, plat: r.plat, step: 1 })
                }}
                className="min-w-[360px]"
              >
                <Table.Header>
                  <Table.Column isRowHeader>Run</Table.Column>
                  <Table.Column>Date</Table.Column>
                  <Table.Column>Platform</Table.Column>
                  <Table.Column>Result</Table.Column>
                </Table.Header>
                <Table.Body>
                  {RUNS.slice()
                    .reverse()
                    .map((r) => (
                      <Table.Row key={r.n} id={String(r.n)} className="cursor-pointer">
                        <Table.Cell>
                          <span className="mono" style={{ fontWeight: 600 }} title={r.id}>
                            {r.n}
                          </span>
                        </Table.Cell>
                        <Table.Cell>
                          <span className="faint" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                            {r.date} · {r.at}
                          </span>
                        </Table.Cell>
                        <Table.Cell>
                          <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                            <span className="picon" style={{ width: 15, height: 15 }}>
                              {PICON[PLAT_ICON[r.plat]]}
                            </span>
                            {platWord(r.plat)}
                          </span>
                        </Table.Cell>
                        <Table.Cell>
                          <span style={{ whiteSpace: 'nowrap' }} title={r.word}>
                            <span className={`dotr d-${r.res}`} />
                            {r.dur}
                          </span>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                </Table.Body>
              </Table.Content>
            </Table.ScrollContainer>
          </Table>
        </div>
        <div className="panel">
          <div
            className="ph"
            title={`Commits: ${Object.entries(R0.sha)
              .map(([k, v]) => `${k}@${v}`)
              .join(' · ')}${R0.dirty ? ' (with uncommitted changes)' : ''}`}
          >
            <h2 className="h2">
              Run {runNo} · {platWord(R0.plat)}
            </h2>
            <span className={`dotr d-${R0.res}`} />
            <span className="faint" style={{ fontSize: 12 }}>
              {R0.date} · {R0.dur}
            </span>
            {R0.prof && <ProfIcon p={R0.prof} />}
          </div>
          <Table variant="secondary" className="rounded-none">
            <Table.ScrollContainer>
              <Table.Content
                aria-label={`Flows in run ${runNo}`}
                selectionMode="single"
                selectedKeys={new Set([showFlow])}
                disallowEmptySelection
                onSelectionChange={(keys) => {
                  if (keys !== 'all') {
                    const k = [...keys][0]
                    if (k) setRuns({ flow: String(k) })
                  }
                }}
                className="min-w-[480px]"
              >
                <Table.Header>
                  <Table.Column isRowHeader>Flow</Table.Column>
                  <Table.Column>Result</Table.Column>
                  <Table.Column>Time</Table.Column>
                  <Table.Column>Note</Table.Column>
                </Table.Header>
                <Table.Body>
                  {flows.map((x) => (
                    <Table.Row key={x.f.id} id={x.f.id} className="cursor-pointer">
                      <Table.Cell>
                        <span className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                          <FlowTitle f={x.f} size="sm" />
                          {x.f.t.length > 1 && (
                            <span className="sysrow">
                              {x.f.t.map((t) => (
                                <SysIcon key={t} s={t} size={13} title={sysLabel(t)} />
                              ))}
                            </span>
                          )}
                        </span>
                      </Table.Cell>
                      <Table.Cell>
                        <span style={{ whiteSpace: 'nowrap' }}>
                          <span className={`dotr d-${x.r.r}`} />
                          {x.r.word}
                        </span>
                      </Table.Cell>
                      <Table.Cell>
                        <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                          {x.r.s}
                        </span>
                      </Table.Cell>
                      <Table.Cell>
                        <span className="faint" style={{ fontSize: 12 }}>
                          {x.r.note}
                        </span>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Content>
            </Table.ScrollContainer>
          </Table>
          <div style={{ padding: 16, borderTop: '1px solid var(--border)' }}>
            <div
              className="sec"
              style={{
                textTransform: 'none',
                letterSpacing: 0,
                fontSize: 13,
                color: 'var(--text)',
              }}
            >
              <FlowTitle f={f} />
              {visit && (
                <span className="faint" style={{ fontWeight: 500, marginLeft: 8 }}>
                  {visit.items.length} steps
                </span>
              )}
            </div>
            {!FLOWS.length || !visit ? (
              <div className="empty">No steps recorded.</div>
            ) : (
              <div className="flowfilm">
                {visit.items.map((it) => {
                  const site = SC[it.screen ?? '']?.kind === 'site'
                  const w = site ? 190 : 96
                  const title = `Step ${it.step} · ${it.target}${it.screen ? ` · ${it.screen}` : ''} · ${it.result}${it.status ? ` · shows ${it.status}` : ''} · ${it.ms} ms${it.error ? ` · ${it.error}` : ''}`
                  return (
                    <button
                      type="button"
                      key={it.step}
                      className="fi"
                      style={{ maxWidth: w + 14 }}
                      title={title}
                      onClick={() => it.screen && openStep(it.screen)}
                    >
                      <span className="rl" style={{ fontSize: 11, color: 'var(--text-2)' }}>
                        <b>{it.step}</b>
                        {it.result !== 'ok' && (
                          <span className={`dotr d-${it.result === 'failed' ? 'fail' : 'skip'}`} />
                        )}
                        {' · '}
                        <span className="mono">
                          {it.screen?.slice(it.target.length + 1) ?? it.target}
                        </span>
                      </span>
                      {it.image ? (
                        <Shot
                          hash={it.image}
                          size={sizeOf(it.screen ?? '', it.profile ?? R0.prof)}
                          width={w}
                          alt={it.screen ?? `step ${it.step}`}
                        />
                      ) : it.notCaptured ? (
                        <span className="stepmark nocap">Not captured (capture: false)</span>
                      ) : (
                        <span className="stepmark">
                          <SysIcon s={it.target} size={16} title={sysLabel(it.target)} />
                        </span>
                      )}
                      <span className="stepmeta">
                        <span>
                          {sysLabel(it.target)} · {STEP_WORD[it.result] ?? it.result}
                        </span>
                        {it.status && <StatusBadge status={it.status} />}
                        <span className="mono">{stepTime(it.ms)}</span>
                        {it.error && <span className="err">{it.error}</span>}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
