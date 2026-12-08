import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { capturesOf } from '../../src/model/query.ts'
import { KINDS, M } from '../data'
import { Button, Table } from '@heroui/react'

const c = (cls: string, t: string) => <span className={cls}>{t}</span>
const P = (t: string) => (
  <>
    {c('p', '❯')} {c('c', t)}
  </>
)
type Line = { node: ReactNode; cmd?: boolean }
/* The real commands, on this store's own runs and screens; outputs in the CLI's own text format. */
function linesOf(): Line[] {
  const L: Line[] = []
  const say = (t: string) => L.push({ node: c('d', `# ${t}`) })
  const cmd = (t: string) => L.push({ node: P(t), cmd: true })
  const out = (node: ReactNode) => L.push({ node })
  const runs = M.runs.slice(-3).reverse()
  say('what ran lately')
  cmd('trazo runs --limit 3')
  for (const r of runs) {
    // As `trazo runs` prints it.
    const notOk = (['failed', 'interrupted', 'running'] as const)
      .map((word) => {
        const names = r.flows.filter((f) => f.result === word).map((f) => f.name)
        return names.length ? `${word}: ${names.join(', ')}` : ''
      })
      .filter(Boolean)
    const commits = r.commits
      .map((x) => `${x.repo}@${x.commit.slice(0, 7)}${x.dirty ? '+dirty' : ''}`)
      .join(' ')
    out(
      <>
        {c('c', r.id)} {r.platform} {r.result} {r.flows.length} flows
        {notOk.length ? c('x', ` (${notOk.join('; ')})`) : ''} {c('d', commits)}
      </>,
    )
  }
  const ch = [...M.changes].reverse().find((x) => x.kind !== 'masked')
  if (ch) {
    const [a, b] = [ch.from, ch.to]
    out('')
    say(`what changed between two runs, here on ${ch.screen}`)
    cmd(`trazo diff ${a} ${b} --screen ${ch.screen} --profile ${ch.profile}`)
    for (const f of ch.flows) {
      out(
        <>
          flow {c('c', f)} ({ch.profile}): A ok; B ok
        </>,
      )
      out(
        <>
          {'  '}
          {ch.kind === 'changed' ? 'changed' : KINDS[ch.kind]} {c('k', ch.screen)}
          {ch.sentences.length ? `: ${ch.sentences.slice(0, 3).join('; ')}` : ''}
        </>,
      )
    }
    out('')
    say('one screen across runs')
    cmd(`trazo history ${ch.screen} --profile ${ch.profile}`)
    out(`${ch.screen} ${ch.profile}`)
    for (const x of capturesOf(M, ch.screen, ch.profile).slice(-3))
      out(
        <>
          {'  '}
          {x.run} {x.flow} step {x.step} {x.result} {c('d', `${x.image.slice(0, 12)}…`)}
        </>,
      )
    out('')
    say('the agent says whether the change was meant')
    cmd(`trazo label ${ch.screen} intended --reason "…" --runs ${a} ${b} --profile ${ch.profile}`)
    out(c('d', 'saved to the labels table; the viewer shows it'))
  }
  out('')
  cmd('trazo accept')
  out(
    c(
      'x',
      'There is no accept command: only a person accepts a change, from the local viewer. Agents label it: `trazo label`.',
    ),
  )
  out('')
  out(
    <>
      {c('p', '❯')} <span className="cur" />
    </>,
  )
  return L
}

let playedOnce = false

export function AgentView() {
  const LINES = useMemo(linesOf, [])
  const [shown, setShown] = useState(playedOnce ? LINES.length : 0)
  const [play, setPlay] = useState(playedOnce ? 0 : 1)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!play) return
    let i = 0
    setShown(0)
    const step = () => {
      if (i >= LINES.length) {
        playedOnce = true
        return
      }
      const isCmd = LINES[i].cmd
      i++
      setShown(i)
      timer.current = window.setTimeout(step, isCmd ? 520 : 55)
    }
    step()
    return () => window.clearTimeout(timer.current)
  }, [play])

  const steps = [
    ['Write flow', 'flows/*.flow.yaml'],
    ['Validate', 'trazo validate'],
    ['Run', 'trazo run'],
    ['Diff', 'trazo diff --json'],
    ['Label', 'trazo label'],
  ]
  const cx = 190,
    cy = 180,
    rr = 120
  const pts = steps.map((_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / steps.length
    return [cx + rr * Math.cos(a), cy + rr * Math.sin(a)]
  })
  const cmds: [string, string, boolean][] = [
    ['trazo validate', 'checks flow files', true],
    ['trazo runs', 'lists the runs', true],
    ['trazo screens', 'lists screens and UI elements', true],
    ['trazo run', 'plays the flows', true],
    ['trazo diff', 'compares two runs', true],
    ['trazo history', 'one screen across runs', true],
    ['trazo why', 'explains one change', true],
    ['trazo label', 'marks bug or intended', true],
    ['trazo serve', 'local viewer: accept or reject', false],
    ['trazo publish', 'read-only copy of this viewer', true],
  ]

  return (
    <div className="pad">
      <div className="hero">
        <div>
          <h1 className="h1">Agent</h1>
          <div className="sub">
            The same data as the viewer, as JSON and plain text. Agents can diff, explain and label.
            Accepting stays with a person.
          </div>
        </div>
        <Button variant="secondary" size="sm" onPress={() => setPlay((p) => p + 1)}>
          ↻ Replay
        </Button>
      </div>
      <div className="ag-grid">
        <div className="term">
          <div className="tb">
            <i style={{ background: '#ff5f57' }} />
            <i style={{ background: '#febc2e' }} />
            <i style={{ background: '#28c840' }} />
            <span>trazo · terminal</span>
          </div>
          <pre aria-live="off">
            {LINES.map((l, i) => (
              <span key={i} className={`tl${i < shown ? '' : ' hid'}`}>
                {l.node}
              </span>
            ))}
          </pre>
        </div>
        <div className="grid" style={{ alignContent: 'start' }}>
          <div className="panel">
            <div className="ph">
              <h2 className="h2">The loop</h2>
            </div>
            <div className="loop" style={{ padding: '8px 16px 4px' }}>
              <svg
                viewBox="0 0 380 370"
                role="img"
                aria-label="Agent loop: write flow, validate, run, diff, label"
              >
                <defs>
                  <marker
                    id="lp"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto-start-reverse"
                  >
                    <path d="M0 0L10 5L0 10z" style={{ fill: 'var(--accent)' }} />
                  </marker>
                </defs>
                {pts.map((p, i) => {
                  const q = pts[(i + 1) % pts.length],
                    mx = (p[0] + q[0]) / 2,
                    my = (p[1] + q[1]) / 2,
                    ox = (mx - cx) * 0.22,
                    oy = (my - cy) * 0.22,
                    a = 0.2
                  const sx2 = p[0] + (q[0] - p[0]) * a,
                    sy2 = p[1] + (q[1] - p[1]) * a,
                    ex = p[0] + (q[0] - p[0]) * (1 - a),
                    ey = p[1] + (q[1] - p[1]) * (1 - a)
                  return (
                    <path
                      key={`a${i}`}
                      d={`M${sx2} ${sy2} Q ${mx + ox} ${my + oy} ${ex} ${ey}`}
                      fill="none"
                      style={{ stroke: 'var(--accent)' }}
                      strokeWidth={2}
                      markerEnd="url(#lp)"
                    />
                  )
                })}
                {pts.map((p, i) => (
                  <g key={`b${i}`}>
                    <rect
                      x={p[0] - 62}
                      y={p[1] - 24}
                      width={124}
                      height={48}
                      rx={12}
                      style={{
                        fill: 'var(--panel)',
                        stroke: i === 4 ? 'var(--gone)' : 'var(--border-2)',
                      }}
                    />
                    <text
                      x={p[0]}
                      y={p[1] - 3}
                      textAnchor="middle"
                      style={{ fill: 'var(--text)', fontSize: 13, fontWeight: 600 }}
                    >
                      {steps[i][0]}
                    </text>
                    <text
                      x={p[0]}
                      y={p[1] + 13}
                      textAnchor="middle"
                      style={{ fill: 'var(--text-3)', fontSize: 10.5, fontFamily: 'var(--mono)' }}
                    >
                      {steps[i][1]}
                    </text>
                  </g>
                ))}
                <text
                  x={cx}
                  y={cy - 4}
                  textAnchor="middle"
                  style={{ fill: 'var(--text-2)', fontSize: 12 }}
                >
                  until the diff
                </text>
                <text
                  x={cx}
                  y={cy + 12}
                  textAnchor="middle"
                  style={{ fill: 'var(--text-2)', fontSize: 12 }}
                >
                  only shows what
                </text>
                <text
                  x={cx}
                  y={cy + 28}
                  textAnchor="middle"
                  style={{ fill: 'var(--text-2)', fontSize: 12 }}
                >
                  the task asked for
                </text>
              </svg>
            </div>
          </div>
          <div className="panel">
            <div className="ph">
              <h2 className="h2">Who can do what</h2>
              <span className="faint" style={{ fontSize: 12 }}>
                every command takes --json
              </span>
            </div>
            <Table variant="secondary" className="rounded-none">
              <Table.ScrollContainer>
                <Table.Content aria-label="Commands and who can run them">
                  <Table.Header>
                    <Table.Column isRowHeader>Command</Table.Column>
                    <Table.Column>Does</Table.Column>
                    <Table.Column>Agent</Table.Column>
                    <Table.Column>Person</Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {cmds.map((r) => (
                      <Table.Row key={r[0]} id={r[0]}>
                        <Table.Cell>
                          <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                            {r[0]}
                          </span>
                        </Table.Cell>
                        <Table.Cell>
                          <span className="faint" style={{ fontSize: 12 }}>
                            {r[1]}
                          </span>
                        </Table.Cell>
                        <Table.Cell>
                          {r[2] ? (
                            <span className="ins">✓</span>
                          ) : (
                            <span className="faint" style={{ fontSize: 11.5 }}>
                              starts it, cannot accept
                            </span>
                          )}
                        </Table.Cell>
                        <Table.Cell>
                          <span className="ins">✓</span>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Content>
              </Table.ScrollContainer>
            </Table>
          </div>
        </div>
      </div>
    </div>
  )
}
