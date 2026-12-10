/* Small shared pieces: badges, flow titles, icons. Generic UI comes from HeroUI. */
import { Button, Chip, Dropdown, Kbd, Label } from '@heroui/react'
import type { ReactNode } from 'react'
import {
  canAccept,
  isAccepted,
  isPartlyAccepted,
  KINDS,
  M,
  PROFILES,
  SC,
  TARGETS,
  type Change,
  type Flow,
  type Kind,
  type ProfKey,
} from './data'
import { useApp } from './state'

export function KindBadge({ k }: { k: Kind }) {
  return <span className={`kind k-${k}`}>{KINDS[k]}</span>
}

const STATUS_TIP: Record<string, string> = {
  loading: 'The screen was still loading: never a baseline, and not compared as a design change.',
  error: 'The screen showed an error: never a baseline, and not compared as a design change.',
  'auth-wall': 'The screen asked to sign in.',
  'empty-state': 'The screen had nothing to show.',
  'not-found':
    'The same route with an id that cannot exist looks the same: likely a "not found" page. Never a baseline, and not compared as a design change.',
}
/* what a capture shows, when it is not ok (spec 6.5) */
export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`stat st-${status}`} title={STATUS_TIP[status] ?? status}>
      {status}
    </span>
  )
}

export function LabelPill({ c }: { c: Change }) {
  useApp() // re-render after the model is fetched again
  if (isAccepted(c))
    return (
      <Chip size="sm" color="accent" variant="soft">
        ✓ accepted
      </Chip>
    )
  if (c.kind === 'masked')
    return (
      <Chip size="sm" variant="soft">
        ignored · masked
      </Chip>
    )
  if (!c.label)
    return (
      <Chip size="sm" variant="soft">
        unlabeled
      </Chip>
    )
  return (
    <Chip
      size="sm"
      color={c.label === 'bug' ? 'danger' : 'success'}
      variant="soft"
      title={c.labelBy === 'person' ? 'Labeled by a person' : 'Labeled by an agent'}
    >
      {c.label}
      {c.labelBy === 'person' ? ' · person' : ''}
    </Chip>
  )
}

/**
 * A change's actions: Accept as the main one; labeling and undo in "⋯". In a hosted (read-only)
 * viewer only the `extra` items are left, or nothing.
 */
export function Decide({
  c,
  extra = [],
  variant = 'primary',
}: {
  c: Change
  extra?: { id: string; text: string; danger?: boolean; run(): void }[]
  variant?: 'primary' | 'secondary'
}) {
  const app = useApp()
  if (M.readOnly || c.kind === 'masked')
    return extra.length ? <MoreMenu label={`More for ${c.screen}`} items={extra} /> : null
  const accepted = isAccepted(c)
  const items = [
    ...(isPartlyAccepted(c)
      ? [{ id: 'undo', text: 'Undo accept', run: () => app.unaccept(c) }]
      : []),
    {
      id: 'bug',
      text: 'Label as bug…',
      danger: true,
      run: () => app.askLabel(c, 'bug'),
    },
    { id: 'intended', text: 'Label as intended…', run: () => app.askLabel(c, 'intended') },
    ...extra,
  ]
  return (
    <>
      <MoreMenu label={`More for ${c.screen}`} items={items} />
      {!accepted && canAccept(c) && (
        <Button
          size="sm"
          variant={variant}
          onPress={() => app.accept(c)}
          aria-label={`Accept ${c.screen}, run ${c.run}`}
        >
          ✓ Accept
        </Button>
      )}
    </>
  )
}

/* A device profile is an icon; its plain name shows on hover. */
export const profWord = (p: ProfKey): string => PROFILES[p]?.long ?? p
export function ProfIcon({ p, size = 15, extra }: { p: ProfKey; size?: number; extra?: string }) {
  const t = profWord(p) + (extra ? ` · ${extra}` : '')
  return (
    <span
      className="picon"
      title={t}
      role="img"
      aria-label={t}
      style={{ width: size, height: size }}
    >
      {PICON[PROFILES[p]?.icon ?? 'phone']}
    </span>
  )
}
/* the profile a change was seen on: its icon; a site's change gets the site's icon */
export function ProfIcons({ c, extra }: { c: Change; extra?: string }) {
  const tail = extra ? ` · ${extra}` : ''
  const sc = SC[c.screen]
  if (sc && sc.kind === 'site')
    return (
      <span className="picons">
        <SysIcon s={sc.t} size={15} title={`${sysLabel(sc.t)}, ${profWord(c.prof)}${tail}`} />
      </span>
    )
  return (
    <span className="picons">
      <ProfIcon p={c.prof} extra={extra} />
    </span>
  )
}

/* "⋯": the secondary actions of a card */
export const MoreIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="5" cy="12" r="1.9" />
    <circle cx="12" cy="12" r="1.9" />
    <circle cx="19" cy="12" r="1.9" />
  </svg>
)
export function MoreMenu({
  label,
  items,
}: {
  label: string
  items: { id: string; text: string; danger?: boolean; run(): void }[]
}) {
  return (
    <Dropdown>
      <Button size="sm" variant="ghost" isIconOnly aria-label={label}>
        {MoreIcon}
      </Button>
      <Dropdown.Popover placement="bottom end" className="min-w-[180px]">
        <Dropdown.Menu aria-label={label} onAction={(k) => items.find((i) => i.id === k)?.run()}>
          {items.map((i) => (
            <Dropdown.Item
              key={i.id}
              id={i.id}
              textValue={i.text}
              variant={i.danger ? 'danger' : 'default'}
            >
              <Label>{i.text}</Label>
            </Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  )
}

/* A flow everywhere it is listed: the plain sentence only; the short name shows on hover. */
export function FlowTitle({ f, size = 'md' }: { f: Flow; size?: 'sm' | 'md' }) {
  return (
    <span className="ftitle" title={f.id}>
      <span className="tt" style={{ fontSize: size === 'sm' ? 12.5 : 13.5 }}>
        {f.title}
      </span>
    </span>
  )
}

export function K({ children }: { children: ReactNode }) {
  return (
    <Kbd>
      <Kbd.Content>{children}</Kbd.Content>
    </Kbd>
  )
}

const sv = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  width: 19,
  height: 19,
}
export const Icons = {
  overview: (
    <svg {...sv}>
      <path d="M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z" />
    </svg>
  ),
  map: (
    <svg {...sv}>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="8" r="2.5" />
      <circle cx="8" cy="18" r="2.5" />
      <path d="M8.4 6.3l7.2 1.2M6.5 8.4l1.1 7.2M16.3 9.8l-6.5 6.6" />
    </svg>
  ),
  review: (
    <svg {...sv}>
      <path d="M9 11l3 3 8-8" />
      <path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9" />
    </svg>
  ),
  flows: (
    <svg {...sv}>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <path d="M6 8.5V15a3 3 0 0 0 3 3h6.5M18 15.5V9a3 3 0 0 0-3-3H8.5" />
    </svg>
  ),
  runs: (
    <svg {...sv}>
      <path d="M4 6h9M4 12h9M4 18h9" />
      <path d="M16 8.5l5 3.5-5 3.5z" />
    </svg>
  ),
  agent: (
    <svg {...sv}>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M7.5 10l3 2.5-3 2.5M12.5 15.5h4" />
    </svg>
  ),
  moon: (
    <svg {...sv} width={17} height={17}>
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
    </svg>
  ),
  sun: (
    <svg {...sv} width={17} height={17}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  ),
  prev: (
    <svg {...sv} width={16} height={16} strokeWidth={2}>
      <path d="M14.5 6l-6 6 6 6" />
    </svg>
  ),
  next: (
    <svg {...sv} width={16} height={16} strokeWidth={2}>
      <path d="M9.5 6l6 6-6 6" />
    </svg>
  ),
  keys: (
    <svg {...sv}>
      <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
      <path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M7 14h10" />
    </svg>
  ),
  right: (
    <svg {...sv} width={15} height={15}>
      <rect x="2.5" y="9" width="5" height="6" rx="1" />
      <rect x="16.5" y="4" width="5" height="6" rx="1" />
      <rect x="16.5" y="14" width="5" height="6" rx="1" />
      <path d="M7.5 12h4.5M12 7v10M12 7h4.5M12 17h4.5" />
    </svg>
  ),
  down: (
    <svg {...sv} width={15} height={15}>
      <rect x="9" y="2.5" width="6" height="5" rx="1" />
      <rect x="4" y="16.5" width="6" height="5" rx="1" />
      <rect x="14" y="16.5" width="6" height="5" rx="1" />
      <path d="M12 7.5V12M7 12h10M7 12v4.5M17 12v4.5" />
    </svg>
  ),
}
export const PICON: Record<string, ReactNode> = {
  phone: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <rect x="7" y="2.5" width="10" height="19" rx="2.6" />
      <path d="M11 18.5h2" />
    </svg>
  ),
  android: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="M5 17v-4a7 7 0 0 1 14 0v4z" />
      <path d="M8.5 6.5 7 4.5M15.5 6.5 17 4.5" />
      <circle cx="9.5" cy="12.5" r=".9" fill="currentColor" stroke="none" />
      <circle cx="14.5" cy="12.5" r=".9" fill="currentColor" stroke="none" />
    </svg>
  ),
  web: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18" />
    </svg>
  ),
  desk: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M9 20h6M12 16v4" />
    </svg>
  ),
  aa: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 18 8 6l5 12M4.8 14h6.4" />
      <path d="M15.5 12.5a2.5 2.5 0 1 1 0 5.5 2.5 2.5 0 0 1 0-5.5zM18 12v6" />
    </svg>
  ),
}

/* One icon per kind of system a flow touches: an app is a phone, a site a monitor, a backend a bolt. */
export type SysKey = string
const KIND_PATHS: Record<string, ReactNode> = {
  app: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2.6" />
      <path d="M11 18.5h2" />
    </>
  ),
  site: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M9 20h6M12 16v4" />
    </>
  ),
  backend: <path d="M13 2.5 5 13.5h6l-1 8 8-11h-6z" />,
}
const kindOf = (s: SysKey) => TARGETS.find((t) => t.name === s)?.kind ?? 'app'
/* "backoffice" → "Backoffice"; the target's name is its label */
export const sysLabel = (s: SysKey): string =>
  s ? s[0].toUpperCase() + s.slice(1).replace(/[-_]/g, ' ') : s
export function SysIcon({ s, size = 14, title }: { s: SysKey; size?: number; title?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="sysico"
      aria-label={title}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
    >
      {title && <title>{title}</title>}
      {KIND_PATHS[kindOf(s)]}
    </svg>
  )
}
/* A kind's icon by kind (`app`, `site`, `backend`), for legends that explain the icons. */
export function KindIcon({ kind, size = 14 }: { kind: 'app' | 'site' | 'backend'; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="sysico"
      aria-hidden="true"
    >
      {KIND_PATHS[kind]}
    </svg>
  )
}
/* the same icons as bare SVG children, for drawing inside the map's edge layer */
export function SysGlyph({ s }: { s: SysKey }) {
  return (
    <g
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {KIND_PATHS[kindOf(s)]}
    </g>
  )
}

const CAT_PATHS: Record<string, ReactNode> = {
  registration: (
    <>
      <circle cx="10" cy="8" r="3.5" />
      <path d="M3.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6" />
    </>
  ),
  account: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </>
  ),
  requests: (
    <>
      <rect x="5" y="3.5" width="14" height="17" rx="2" />
      <path d="M9 3.5h6v3H9zM9 11h6M9 15h4" />
    </>
  ),
  backoffice: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M9 20h6M12 16v4" />
    </>
  ),
  cases: (
    <>
      <path d="M3.5 7.5h17v12h-17z" />
      <path d="M8.5 7.5V5h7v2.5M3.5 12.5h17" />
    </>
  ),
  partner: (
    <>
      <path d="M4 21V8l8-4 8 4v13" />
      <path d="M9 21v-5h6v5" />
    </>
  ),
  accessibility: (
    <>
      <path d="M3 18 8 6l5 12M4.8 14h6.4" />
      <path d="M15.5 12.5a2.5 2.5 0 1 1 0 5.5 2.5 2.5 0 0 1 0-5.5zM18 12v6" />
    </>
  ),
}
const FOLDER = (
  <path d="M3.5 6.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
)
export function CatIcon({ c, size = 15 }: { c: string; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {CAT_PATHS[c] ?? FOLDER}
    </svg>
  )
}
/* a category is the flow's folder: "backoffice" → "Backoffice"; flows at the top are "Other" */
export const catLabel = (c: string): string =>
  c ? c[0].toUpperCase() + c.slice(1).replace(/[-_]/g, ' ') : 'Other'
