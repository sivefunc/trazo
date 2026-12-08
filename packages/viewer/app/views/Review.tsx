import { useEffect, useRef } from 'react'
import {
  Button,
  Card,
  Label,
  ListBox,
  Select,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
} from '@heroui/react'
import {
  CHANGES,
  KINDS,
  PROFILES,
  PROF_KEYS,
  TARGETS,
  flowById,
  isSite,
  profMatch,
  type Kind,
} from '../data'
import { useApp, type AppState } from '../state'
import {
  FlowTitle,
  KindBadge,
  LabelPill,
  MoreMenu,
  PICON,
  profWord,
  ProfIcons,
  SysIcon,
} from '../ui'
import { ElRows, triFor } from './shared'

export function reviewList(s: AppState) {
  const f = s.rf
  let L =
    s.rscope === 'cmp' ? CHANGES.filter((c) => c.run > s.from && c.run <= s.to) : CHANGES.slice()
  L = L.filter(
    (c) =>
      (f.status === 'all' ||
        (f.status === 'open' ? !s.decided[c.id] && c.kind !== 'masked' : !!s.decided[c.id])) &&
      (f.kind === 'all' || c.kind === f.kind) &&
      (f.label === 'all' || (f.label === 'unlabeled' ? !c.label : c.label === f.label)) &&
      (f.prof === 'all' ||
        (f.prof === 'site' ? isSite(c.screen) : !isSite(c.screen) && profMatch(c, f.prof))),
  )
  return L.sort(
    (a, b) => b.run - a.run || (b.label === 'bug' ? 1 : 0) - (a.label === 'bug' ? 1 : 0),
  )
}

/* one compact filter: the options name themselves, so the label is for screen readers only */
function Pick<T extends string>({
  label,
  value,
  items,
  onChange,
  w,
}: {
  label: string
  value: T
  items: [T, string][]
  onChange(v: T): void
  w: number
}) {
  return (
    <Select
      aria-label={label}
      value={value}
      onChange={(v) => {
        if (typeof v === 'string') onChange(v as T)
      }}
      style={{ width: w }}
      className="max-w-full"
      variant="secondary"
    >
      <Label className="sr">{label}</Label>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {items.map(([v, l]) => (
            <ListBox.Item key={v} id={v} textValue={l}>
              {l}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  )
}

export function Review() {
  const app = useApp()
  const { s, set } = app
  const L = reviewList(s)
  const sel = Math.min(s.rsel, Math.max(0, L.length - 1))
  const open = CHANGES.filter((c) => !s.decided[c.id] && c.kind !== 'masked').length
  const refs = useRef<Record<number, HTMLElement | null>>({})
  useEffect(() => {
    refs.current[sel]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [sel])
  const rf = (p: Partial<AppState['rf']>) => set({ rf: { ...s.rf, ...p }, rsel: 0 })
  return (
    <div className="pad">
      <div className="hero">
        <div>
          <h1 className="h1">Review</h1>
          <div className="sub">{open} waiting for a person · the agent labels, only you accept</div>
        </div>
      </div>
      <div className="filters">
        <Pick
          label="Status"
          w={210}
          value={s.rf.status}
          items={[
            ['open', 'Waiting for a person'],
            ['decided', 'Decided by you'],
            ['all', 'Everything'],
          ]}
          onChange={(v) => rf({ status: v })}
        />
        <Pick
          label="Runs"
          w={150}
          value={s.rscope}
          items={[
            ['all', 'All runs'],
            ['cmp', `Run ${s.from} → ${s.to}`],
          ]}
          onChange={(v) => set({ rscope: v, rsel: 0 })}
        />
        <Pick
          label="Kind"
          w={170}
          value={s.rf.kind}
          items={[
            ['all', 'All kinds'],
            ...(['changed', 'new', 'gone', 'merge', 'split', 'renamed', 'masked'] as Kind[]).map(
              (k) => [k, KINDS[k][0].toUpperCase() + KINDS[k].slice(1)] as [Kind, string],
            ),
          ]}
          onChange={(v) => rf({ kind: v })}
        />
        <Pick
          label="Label"
          w={160}
          value={s.rf.label}
          items={[
            ['all', 'Any label'],
            ['bug', 'Labeled bug'],
            ['intended', 'Labeled intended'],
            ['unlabeled', 'Unlabeled'],
          ]}
          onChange={(v) => rf({ label: v })}
        />
        <ToggleButtonGroup
          aria-label="Profile"
          size="sm"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[s.rf.prof]}
          onSelectionChange={(k) => {
            const v = [...k][0] as AppState['rf']['prof'] | undefined
            if (v) rf({ prof: v })
          }}
        >
          <ToggleButton id="all">All</ToggleButton>
          {PROF_KEYS.map((k) => (
            <Tooltip key={k} delay={200}>
              <ToggleButton id={k} isIconOnly aria-label={profWord(k)}>
                <ToggleButtonGroup.Separator />
                <span className="prof-ico" style={{ display: 'inline-flex' }}>
                  {PICON[PROFILES[k]?.icon ?? 'phone']}
                </span>
              </ToggleButton>
              <Tooltip.Content>{profWord(k)}</Tooltip.Content>
            </Tooltip>
          ))}
          <Tooltip delay={200}>
            <ToggleButton id="site" isIconOnly aria-label="Sites, 1440 px">
              <ToggleButtonGroup.Separator />
              <SysIcon s={TARGETS.find((t) => t.kind === 'site')?.name ?? ''} size={15} />
            </ToggleButton>
            <Tooltip.Content>Sites, 1440 px</Tooltip.Content>
          </Tooltip>
        </ToggleButtonGroup>
      </div>
      <div className="rvw">
        {L.map((c, i) => {
          const t = triFor(c, 150, s.prof)
          const decided = s.decided[c.id]
          const fl = c.flows.map(flowById)
          return (
            <Card
              key={c.id}
              ref={(el) => {
                refs.current[i] = el
              }}
              className={`rc p-0 gap-0${i === sel ? ' sel' : ''}`}
              onClick={() => set({ rsel: i })}
            >
              <div className="rh">
                <KindBadge k={c.kind} />
                <span className="nm">{c.screen}</span>
                <ProfIcons c={c} />
                <span className="faint" style={{ fontSize: 12 }}>
                  run {c.prev} → {c.run}
                </span>
                <span className="grow" style={{ flex: 1 }} />
                <LabelPill c={c} />
              </div>
              <div className="rb">
                <div className="trip">
                  <div className="col">
                    <span className="cl">Before · run {c.prev}</span>
                    {t.before}
                    <span className="faint mono" style={{ fontSize: 10.5 }}>
                      {t.bl}
                    </span>
                  </div>
                  <div className="col">
                    <span className="cl">After · run {c.run}</span>
                    {t.after}
                    <span className="faint mono" style={{ fontSize: 10.5 }}>
                      {t.al}
                    </span>
                  </div>
                  <div
                    className="col"
                    title={c.px != null ? `${c.px}% of pixels changed` : undefined}
                  >
                    <span className="cl">Diff</span>
                    {t.diff}
                    <span className="faint" style={{ fontSize: 10.5 }}>
                      {c.kind === 'changed' || c.kind === 'renamed' || c.kind === 'merge'
                        ? 'changed areas only'
                        : ' '}
                    </span>
                  </div>
                </div>
                <div className="els">
                  <ElRows c={c} />
                  <div className="agentnote" style={{ marginTop: 6 }}>
                    <span className={c.labelBy === 'person' ? 'av hu' : 'av'}>
                      {c.labelBy === 'person' ? 'P' : 'AI'}
                    </span>
                    <div>
                      {c.label ? (
                        <>
                          <b style={{ color: 'var(--text)' }}>
                            {c.labelBy === 'person' ? 'A person' : 'An agent'}
                          </b>{' '}
                          labeled it{' '}
                          <b style={{ color: `var(--${c.label === 'bug' ? 'gone' : 'new'})` }}>
                            {c.label}
                          </b>
                          {c.labelReason ? ` · ${c.labelReason}` : ''}
                        </>
                      ) : c.kind === 'masked' ? (
                        'Ignored: only masked areas changed.'
                      ) : (
                        'No label yet.'
                      )}
                    </div>
                  </div>
                  {decided && (
                    <div className="agentnote">
                      <span className="av hu">Y</span>
                      <div>
                        <b style={{ color: 'var(--text)' }}>You</b> {decided} it in this viewer.
                      </div>
                    </div>
                  )}
                  {fl.length > 0 && (
                    <div style={{ marginTop: 6 }}>
                      <div className="sec" style={{ margin: '0 0 4px' }}>
                        Seen in {fl.length} flow{fl.length === 1 ? '' : 's'}
                      </div>
                      <div className="flowsin">
                        {fl.map((f) => (
                          <FlowTitle key={f.id} f={f} size="sm" />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <div className="rf">
                <span className="faint" style={{ fontSize: 12 }}>
                  {c.kind === 'merge' || c.kind === 'split' || c.kind === 'renamed'
                    ? 'Trazo cannot be sure two screens are the same one. A person confirms.'
                    : c.kind === 'masked'
                      ? 'Masked areas never count as changes.'
                      : `Accept makes run ${c.run} the new baseline for this screen.`}
                </span>
                <span style={{ flex: 1 }} />
                <button type="button" className="linkish" onClick={() => app.openChange(c)}>
                  Open screen
                </button>
                {(decided || c.kind !== 'masked') && (
                  <MoreMenu
                    label={`More for ${c.screen}`}
                    items={
                      decided
                        ? [{ id: 'undo', text: 'Undo', run: () => app.undo(c.id) }]
                        : [
                            {
                              id: 'reject',
                              text: '✕ Reject',
                              danger: true,
                              run: () => app.decide(c.id, 'rejected'),
                            },
                          ]
                    }
                  />
                )}
                {!decided && c.kind !== 'masked' && (
                  <Button size="sm" onPress={() => app.decide(c.id, 'accepted')}>
                    ✓ Accept
                  </Button>
                )}
              </div>
            </Card>
          )
        })}
        {!L.length && <div className="panel empty">Nothing matches these filters.</div>}
      </div>
    </div>
  )
}
