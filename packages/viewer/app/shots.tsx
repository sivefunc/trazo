/* Real screenshots: thumbnails (360 px wide WebP) on the map and in lists, full images on the
   screen page. A screen with no capture yet is a dashed box of the same size. */
import type { ReactNode } from 'react'
import { capAt, imageUrl, type ProfKey, sizeOf, thumbUrl } from './data'

export function Ghost({
  w,
  h,
  children,
  color,
}: {
  w: number
  h: number
  children: ReactNode
  color?: string
}) {
  return (
    <div
      className="ghostbox"
      style={{
        width: Math.round(w),
        height: Math.round(h),
        ...(color ? { borderColor: `var(--${color})`, color: `var(--${color})` } : {}),
      }}
    >
      {children}
    </div>
  )
}
export function GhostW({
  name,
  pk,
  width,
  children,
  color,
}: {
  name: string
  pk: ProfKey
  width: number
  children: ReactNode
  color?: string
}) {
  const [w, h] = sizeOf(name, pk)
  return (
    <Ghost w={width} h={(width * h) / w} color={color}>
      {children}
    </Ghost>
  )
}

/** One screenshot by hash, scaled to `width`; `full` loads the full image instead of the thumbnail. */
export function Shot({
  hash,
  size,
  width,
  full,
  alt,
}: {
  hash: string
  size: [number, number]
  width: number
  full?: boolean
  alt: string
}) {
  const h = Math.round((width * size[1]) / size[0])
  return (
    <div className="th" style={{ width: Math.round(width), height: h }}>
      <img
        src={full ? imageUrl(hash) : thumbUrl(hash)}
        alt={alt}
        width={Math.round(width)}
        height={h}
        loading="lazy"
        decoding="async"
        draggable={false}
      />
    </div>
  )
}

/** The screen as it was at run n: its latest capture at or before it; `hl` shows a highlight image instead. */
export function ShotAt({
  name,
  run,
  pk,
  width,
  hl,
  full,
  empty = 'no capture yet',
}: {
  name: string
  run: number
  pk: ProfKey
  width: number
  hl?: string
  full?: boolean
  empty?: ReactNode
}) {
  const c = capAt(name, run, pk)
  if (!c)
    return (
      <GhostW name={name} pk={pk} width={width}>
        {empty}
      </GhostW>
    )
  return (
    <Shot
      hash={hl ?? c.image}
      size={sizeOf(name, pk)}
      width={width}
      full={full}
      alt={`${name}${hl ? ', changed areas' : ''}`}
    />
  )
}
