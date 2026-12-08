import type { ReactNode } from 'react'
import { type Change, commitsBetween, isSite, type ProfKey, runAt, SC, sizeOf } from '../data'
import { Ghost, Shot, ShotAt } from '../shots'

/* the app profile a change is shown with: its own, or the run's for a site's change */
export function chProf(c: Change, prof: ProfKey): ProfKey {
  if (isSite(c.screen)) return runAt(c.run)?.prof || prof
  return c.prof
}

/* before / after / diff thumbnails for one change */
export function triFor(
  c: Change,
  W0: number,
  prof: ProfKey,
): { before: ReactNode; after: ReactNode; diff: ReactNode; bl: string; al: string } {
  const pk = chProf(c, prof)
  const n = c.screen
  const size = sizeOf(n, pk)
  const W = size[0] > size[1] ? Math.round(W0 * 1.75) : W0
  const box = (txt: ReactNode, color?: string) => (
    <Ghost w={W} h={(size[1] * W) / size[0]} color={color}>
      {txt}
    </Ghost>
  )
  const img = (hash: string | undefined, alt: string, w = W) =>
    hash ? <Shot hash={hash} size={size} width={w} alt={alt} /> : box('—')
  const hl = () =>
    c.raw.highlight ? img(c.raw.highlight, `${n}, changed areas`) : box('no pixel change', c.kind)
  const shot = (name: string, run: number, w = W) => (
    <ShotAt key={name} name={name} run={run} pk={pk} width={w} />
  )
  switch (c.kind) {
    case 'merge':
      return {
        before: (
          <div className="multi">{(c.sources ?? []).map((x) => shot(x, c.prev, W * 0.62))}</div>
        ),
        after: img(c.raw.after, n),
        diff: box(
          <span>
            <b style={{ fontSize: 18 }}>{c.overlap ?? '?'}%</b>
            <br />
            shared text
          </span>,
          'merge',
        ),
        bl: (c.sources ?? []).join(' · '),
        al: n,
      }
    case 'split':
      return {
        before: img(c.raw.before, n),
        after: <div className="multi">{(c.parts ?? []).map((x) => shot(x, c.run, W * 0.8))}</div>,
        diff: box(
          <span>
            <b style={{ fontSize: 18 }}>{c.overlap ?? '?'}%</b>
            <br />
            of the text of {SC[n]?.name ?? n}
            <br />
            is on the new screens
          </span>,
          'split',
        ),
        bl: n,
        al: (c.parts ?? []).join(' + '),
      }
    case 'gone':
      return {
        before: img(c.raw.before, n),
        after: box(`not reached in run ${c.run}`),
        diff: box('screen removed', 'gone'),
        bl: n,
        al: '—',
      }
    case 'new':
      return {
        before: box(`not in run ${c.prev}`),
        after: img(c.raw.after, n),
        diff: box('new screen', 'new'),
        bl: '—',
        al: n,
      }
    case 'renamed':
      return {
        before: shot(c.from ?? n, c.prev),
        after: img(c.raw.after, n),
        diff: box(
          <span>
            <b style={{ fontSize: 18 }}>{c.sim ?? '?'}%</b>
            <br />
            shared text
          </span>,
          'renamed',
        ),
        bl: c.from ?? '',
        al: n,
      }
    case 'masked':
      return {
        before: img(c.raw.before, n),
        after: img(c.raw.after, n),
        diff: box(
          <span>
            only masked areas
            <br />
            changed
          </span>,
          'masked',
        ),
        bl: n,
        al: n,
      }
  }
  return {
    before: img(c.raw.before, `${n}, before`),
    after: img(c.raw.after, `${n}, after`),
    diff: hl(),
    bl: n,
    al: n,
  }
}

/* what the diff says, one line each: the tree diff's sentences, or the screens involved */
export function ElRows({ c }: { c: Change }) {
  const row = (id: string, ch: ReactNode, k: number | string = id) => (
    <div key={k} className="el">
      <span className="id">{id}</span>
      <span className="ch">{ch}</span>
    </div>
  )
  if (c.kind === 'merge')
    return row(
      'screens',
      <>
        <span className="del">{(c.sources ?? []).join(', ')}</span> →{' '}
        <span className="ins">{c.screen}</span>
        {c.overlap != null && ` · ${c.overlap}% shared text`}
      </>,
    )
  if (c.kind === 'split')
    return row(
      'screens',
      <>
        <span className="del">{c.source}</span> →{' '}
        <span className="ins">{(c.parts ?? []).join(' + ')}</span>
        {c.overlap != null && ` · ${c.overlap}% shared text`}
      </>,
    )
  if (c.kind === 'renamed')
    return row(
      'screen',
      <>
        <span className="del">{c.from}</span> → <span className="ins">{c.screen}</span>
        {c.sim != null && ` · ${c.sim}% shared text`}
      </>,
    )
  if (c.kind === 'gone')
    return row(
      'screen',
      <>
        <span className="del">{c.screen}</span> is not reached by any flow in run {c.run}
      </>,
    )
  if (c.kind === 'new')
    return row(
      'screen',
      <>
        <span className="ins">{c.screen}</span> first seen in run {c.run}
      </>,
    )
  if (!c.sentences.length) return row('pixels', c.reason)
  return <>{c.sentences.map((t, i) => row(String(i + 1), t, i))}</>
}

/* the commits between two runs: where each repo moved, and the commits git log found in between */
export function CommitList({ from, to }: { from: number; to: number }) {
  const list = commitsBetween(from, to)
  if (!list.length) return <div className="empty">No new commits recorded.</div>
  return (
    <>
      {list.map((c) => (
        <div key={`${c.run}|${c.repo}`} className="cmt">
          <div className="cmt-h">
            <span className="pf">run {c.run}</span>
            <span className="mono faint">
              {c.repo}@{c.sha}
            </span>
            <span>{c.s}</span>
          </div>
          {c.log.length > 0 && (
            <ul className="cmt-log">
              {c.log.slice(0, 8).map((l) => (
                <li key={l.id}>
                  <span className="mono faint">{l.id.slice(0, 7)}</span> {l.subject}
                </li>
              ))}
              {c.log.length > 8 && <li className="faint">and {c.log.length - 8} more</li>}
            </ul>
          )}
          {c.note && <div className="faint cmt-note">No commit list: {c.note}</div>}
        </div>
      ))}
    </>
  )
}
