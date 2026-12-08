import type { ReactNode } from 'react'
import { Header, Label, ListBox, Select } from '@heroui/react'
import {
  CATEGORIES,
  FLOWS,
  RUNS,
  flowRunAt,
  platWord,
  sizeOf,
  changeFor,
  flowById,
  flowSteps,
  isSite,
  type ProfKey,
} from '../data'
import { ShotAt } from '../shots'
import { useApp } from '../state'
import { alignFlows } from '../mapScene'
import { catLabel } from '../ui'

const COL: Record<string, string> = {
  kept: 'var(--border-2)',
  renamed: 'var(--renamed)',
  merge: 'var(--merge)',
  split: 'var(--split)',
  gone: 'var(--gone)',
  new: 'var(--new)',
  changed: 'var(--changed)',
}

export function FlowsView() {
  const app = useApp()
  const { s, set } = app
  const { flow, from, to } = s.fd,
    pk: ProfKey = s.prof
  const A = flowSteps(flow, from, pk).map((x) => x[0]),
    B = flowSteps(flow, to, pk).map((x) => x[0])
  /* the runs the flow actually ran in, at or before each pick, on this profile */
  const ranA = flowRunAt(flow, from, pk),
    ranB = flowRunAt(flow, to, pk)
  const cols = alignFlows(A, B, from, to, pk)
  const wide = (n: string) => {
    const [w, h] = sizeOf(n, pk)
    return isSite(n) || w > h
  }
  const W = A.concat(B).some(wide) ? 150 : 84
  const cellH = (n: string) => {
    const [w, h] = sizeOf(n, pk)
    return Math.round((h * W) / w)
  }
  const H = Math.max(...A.concat(B).map(cellH))
  const G = 110,
    gap = 30,
    y0 = 8,
    y1 = y0 + H + 24 + 112
  const midY = (y0 + H + 22 + y1) / 2
  let x = G
  const cells: ReactNode[] = [],
    paths: ReactNode[] = [],
    labels: ReactNode[] = []
  const curve = (a: number[], b: number[]) =>
    `M${a[0]} ${a[1]} C ${a[0]} ${(a[1] + b[1]) / 2}, ${b[0]} ${(a[1] + b[1]) / 2}, ${b[0]} ${b[1]}`
  cols.forEach((c, ci) => {
    const k = Math.max(c.top.length, c.bot.length, 1),
      cw = k * (W + 10) - 10
    const pos = (arr: string[], idx: number) =>
      x + (cw - (arr.length * (W + 10) - 10)) / 2 + idx * (W + 10)
    const changed =
      c.t === 'kept' && c.bot[0]
        ? changeFor(c.bot[0], from, to, pk).find((z) => z.kind === 'changed')
        : undefined
    const kc = changed ? 'changed' : c.t
    const outline =
      kc === 'kept'
        ? {}
        : {
            outline: `2px ${c.t === 'gone' ? 'dashed' : 'solid'} ${COL[kc]}`,
            outlineOffset: 3,
            borderRadius: 10,
          }
    c.top.forEach((n, i) =>
      cells.push(
        <div
          key={`t${ci}-${i}`}
          className="cell"
          style={{ left: pos(c.top, i), top: y0, width: W }}
          onClick={() => app.openScreen(n)}
        >
          <div
            style={{
              ...(c.t === 'gone' || c.t === 'merge' || c.t === 'split' ? outline : {}),
              ...(c.t === 'gone' ? { opacity: 0.6, filter: 'grayscale(1)' } : {}),
            }}
          >
            <ShotAt name={n} run={from} pk={pk} width={W} />
          </div>
          <span className="cn" title={n}>
            {n}
          </span>
        </div>,
      ),
    )
    c.bot.forEach((n, i) =>
      cells.push(
        <div
          key={`b${ci}-${i}`}
          className="cell"
          style={{ left: pos(c.bot, i), top: y1, width: W }}
          onClick={() => app.openScreen(n)}
        >
          <div style={c.t !== 'gone' ? outline : undefined}>
            <ShotAt name={n} run={to} pk={pk} width={W} hl={changed?.raw.highlight} />
          </div>
          <span className="cn" title={n}>
            {n}
          </span>
        </div>,
      ),
    )
    const tops = c.top.map((n, i) => [pos(c.top, i) + W / 2, y0 + cellH(n) + 24]),
      bots = c.bot.map((_, i) => [pos(c.bot, i) + W / 2, y1 - 6])
    const cx = x + cw / 2
    const lab = (t1: string, t2?: string) =>
      labels.push(
        <g key={`l${ci}`}>
          <text x={cx} y={midY - (t2 ? 5 : -4)} textAnchor="middle" style={{ fill: COL[kc] }}>
            {t1}
          </text>
          {t2 && (
            <text
              x={cx}
              y={midY + 10}
              textAnchor="middle"
              style={{ fill: COL[kc], fontWeight: 500 }}
            >
              {t2}
            </text>
          )}
        </g>,
      )
    if (c.t === 'kept' && tops.length && bots.length) {
      paths.push(
        <path
          key={`p${ci}`}
          d={curve(tops[0], bots[0])}
          style={{ stroke: COL[kc] }}
          markerEnd={`url(#fa-${kc})`}
        />,
      )
      if (changed) lab('changed', changed.label === 'bug' ? 'bug' : '')
    }
    if (c.t === 'renamed') {
      paths.push(
        <path
          key={`p${ci}`}
          d={curve(tops[0], bots[0])}
          style={{ stroke: COL.renamed }}
          markerEnd="url(#fa-renamed)"
        />,
      )
      lab(`${c.top[0]} → ${c.bot[0]}`, `${c.c!.sim}% similar`)
    }
    if (c.t === 'merge') {
      tops.forEach((t, i) =>
        paths.push(
          <path
            key={`p${ci}-${i}`}
            d={curve(t, bots[0])}
            style={{ stroke: COL.merge }}
            markerEnd="url(#fa-merge)"
          />,
        ),
      )
      lab(`${c.top.length} → 1 · possible merge`, `${c.c!.overlap}% text overlap`)
    }
    if (c.t === 'split') {
      bots.forEach((b, i) =>
        paths.push(
          <path
            key={`p${ci}-${i}`}
            d={curve(tops[0], b)}
            style={{ stroke: COL.split }}
            markerEnd="url(#fa-split)"
          />,
        ),
      )
      lab(`1 → ${c.bot.length} · possible split`, `${c.c!.overlap}% text overlap`)
    }
    if (c.t === 'gone') {
      const t = tops[0]
      paths.push(
        <path
          key={`p${ci}`}
          d={`M${t[0]} ${t[1]} L ${t[0]} ${midY - 22}`}
          style={{ stroke: COL.gone, strokeDasharray: '4 4' }}
        />,
      )
      labels.push(
        <text key={`l${ci}`} x={t[0]} y={midY - 6} textAnchor="middle" style={{ fill: COL.gone }}>
          ✕ removed
        </text>,
      )
    }
    if (c.t === 'new') {
      const b = bots[0]
      paths.push(
        <path
          key={`p${ci}`}
          d={`M${b[0]} ${midY + 16} L ${b[0]} ${b[1]}`}
          style={{ stroke: COL.new, strokeDasharray: '4 4' }}
          markerEnd="url(#fa-new)"
        />,
      )
      labels.push(
        <text key={`l${ci}`} x={b[0]} y={midY + 6} textAnchor="middle" style={{ fill: COL.new }}>
          + new
        </text>,
      )
    }
    x += cw + gap
  })
  const totalW = x - gap + 20,
    totalH = y1 + H + 30
  /* summary */
  const lines: ReactNode[] = []
  cols.forEach((c, i) => {
    if (c.t === 'merge')
      lines.push(
        <div key={i}>
          <span style={{ color: 'var(--merge)' }}>merge </span> {c.top.join(', ')} → {c.bot[0]} ·{' '}
          {c.c!.overlap}% text overlap · a person confirms
        </div>,
      )
    if (c.t === 'renamed')
      lines.push(
        <div key={i}>
          <span style={{ color: 'var(--renamed)' }}>rename </span> {c.top[0]} → {c.bot[0]} ·{' '}
          {c.c!.sim}% similar
        </div>,
      )
    if (c.t === 'split')
      lines.push(
        <div key={i}>
          <span style={{ color: 'var(--split)' }}>split </span> {c.top[0]} → {c.bot.join(' + ')} ·{' '}
          {c.c!.overlap}% text overlap · a person confirms
        </div>,
      )
    if (c.t === 'gone')
      lines.push(
        <div key={i}>
          <span style={{ color: 'var(--gone)' }}>gone </span> {c.top[0]}
        </div>,
      )
    if (c.t === 'new')
      lines.push(
        <div key={i}>
          <span style={{ color: 'var(--new)' }}>new </span> {c.bot[0]}
        </div>,
      )
  })
  const kept = cols.filter((c) => c.t === 'kept' && c.top.length).length
  const chg = cols.filter(
    (c) =>
      c.t === 'kept' &&
      c.bot[0] &&
      changeFor(c.bot[0], from, to, pk).some((z) => z.kind === 'changed'),
  ).length
  lines.push(
    <div key="kept">
      <span className="faint">kept </span> {kept} screens
      {chg ? `, ${chg} of them changed` : ', none changed'}
    </div>,
  )
  const d = B.length - A.length
  const sentence =
    d === 0
      ? `Same number of steps (${A.length}).`
      : `${d < 0 ? `${Math.abs(d)} step${d === -1 ? '' : 's'} shorter` : `${d} step${d === 1 ? '' : 's'} longer`}: ${A.length} → ${B.length} steps.`
  const run = (n: number) => RUNS[n - 1]
  const f = flowById(flow)
  const fd = (p: Partial<typeof s.fd>) => set({ fd: { ...s.fd, ...p } })

  return (
    <div className="pad">
      <div className="hero">
        <div>
          <h1
            className="h1"
            title="Steps are matched by name, then by the merge, split and rename hints"
          >
            Flow diff
          </h1>
        </div>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <Select
            aria-label="Flow"
            value={flow}
            onChange={(v) => {
              if (typeof v === 'string') fd({ flow: v })
            }}
            className="w-[340px] max-w-full"
          >
            <Label>Flow</Label>
            <Select.Trigger>
              <Select.Value>
                {({ defaultChildren, isPlaceholder }) =>
                  isPlaceholder ? (
                    defaultChildren
                  ) : (
                    <span className="ftitle" style={{ textAlign: 'left' }} title={f.id}>
                      <span className="tt" style={{ fontSize: 13 }}>
                        {f.title}
                      </span>
                    </span>
                  )
                }
              </Select.Value>
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {CATEGORIES.map((c) => (
                  <ListBox.Section key={c}>
                    <Header>{catLabel(c)}</Header>
                    {FLOWS.filter((x) => x.cat === c).map((x) => (
                      <ListBox.Item key={x.id} id={x.id} textValue={x.title}>
                        <div className="ftitle" title={x.id}>
                          <Label>{x.title}</Label>
                        </div>
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    ))}
                  </ListBox.Section>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
          <RunPick
            label="From run"
            value={from}
            disabled={(n: number) => n >= to}
            onChange={(v) => fd({ from: v })}
          />
          <span className="faint" style={{ paddingBottom: 8 }}>
            →
          </span>
          <RunPick
            label="To run"
            value={to}
            disabled={(n: number) => n <= from}
            onChange={(v) => fd({ to: v })}
          />
        </div>
      </div>
      <div className="fd-sum">
        <div className="h">
          <span style={{ fontWeight: 500 }}>{sentence}</span>
        </div>
        <div style={{ whiteSpace: 'pre' }}>{lines}</div>
      </div>
      <div className="fdwrap">
        <div className="fdc" style={{ width: totalW, height: totalH }}>
          <div className="rowlbl" style={{ top: y0 + 4 }}>
            Run {from}
            <br />
            <span style={{ fontWeight: 500, textTransform: 'none', letterSpacing: 0 }}>
              {ranA ? (ranA === from ? run(from)?.date : `ran in run ${ranA}`) : 'did not run yet'}
              <br />
              {A.length} screens
            </span>
          </div>
          <div className="rowlbl" style={{ top: y1 + 4 }}>
            Run {to}
            <br />
            <span style={{ fontWeight: 500, textTransform: 'none', letterSpacing: 0 }}>
              {ranB ? (ranB === to ? run(to)?.date : `ran in run ${ranB}`) : 'did not run yet'}
              <br />
              {B.length} screens
            </span>
          </div>
          <svg width={totalW} height={totalH}>
            <defs>
              {Object.keys(COL).map((k) => (
                <marker
                  key={k}
                  id={`fa-${k}`}
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M0 0L10 5L0 10z" style={{ fill: COL[k] }} />
                </marker>
              ))}
            </defs>
            {paths}
            {labels}
          </svg>
          {cells}
        </div>
      </div>
      <div className="legend" style={{ marginTop: 12 }}>
        {[
          ['kept', 'border-2'],
          ['changed', 'changed'],
          ['renamed', 'renamed'],
          ['possible merge', 'merge'],
          ['possible split', 'split'],
          ['gone', 'gone'],
          ['new', 'new'],
        ].map((z) => (
          <span key={z[0]}>
            <i style={{ color: `var(--${z[1]})` }} />
            {z[0]}
          </span>
        ))}
      </div>
    </div>
  )
}

function RunPick({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string
  value: number
  disabled(n: number): boolean
  onChange(v: number): void
}) {
  return (
    <Select
      aria-label={label}
      value={String(value)}
      onChange={(v) => {
        if (typeof v === 'string') onChange(+v)
      }}
      disabledKeys={RUNS.filter((r) => disabled(r.n)).map((r) => String(r.n))}
      className="w-[160px]"
    >
      <Label>{label}</Label>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {RUNS.map((r) => (
            <ListBox.Item key={r.n} id={String(r.n)} textValue={`Run ${r.n}`}>
              Run {r.n} · {platWord(r.plat)}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  )
}
