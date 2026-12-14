// One screen's pixel diff (spec 6.6): decode with sharp, paint the masks, compare with pixelmatch,
// group the changed pixels, tell moved regions from changed ones, and draw a highlight image.

import pixelmatch from 'pixelmatch'
import sharp from 'sharp'
import { findMoves, grayOf, groupRegions, type Moved, type Rect } from './regions.ts'

export type { Moved, Rect } from './regions.ts'

export interface PixelDiff {
  sizeA: [number, number]
  sizeB: [number, number]
  sizeChanged: boolean
  changedRatio: number // changed pixels / pixels compared
  changed: Rect[] // regions that changed in place
  moved: Moved[] // regions found again nearby (spec 6.6)
  highlight: Uint8Array // lossless WebP: B dimmed, changed boxes in red, moved arrows in blue
}

const MASK_COLOR = [255, 0, 255, 255] as const

interface Raw {
  data: Uint8Array
  width: number
  height: number
}

async function decode(image: Uint8Array): Promise<Raw> {
  const { data, info } = await sharp(image)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return {
    data: new Uint8Array(data.buffer, data.byteOffset, data.length),
    width: info.width,
    height: info.height,
  }
}

/** The image on a w × h canvas, top-left aligned; the rest is transparent. */
function pad(img: Raw, w: number, h: number): Uint8Array {
  if (img.width === w && img.height === h) return new Uint8Array(img.data)
  const out = new Uint8Array(w * h * 4)
  for (let y = 0; y < img.height; y++)
    out.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), y * w * 4)
  return out
}

function paint(rgba: Uint8Array, w: number, h: number, rects: Rect[]): void {
  for (const [rx, ry, rw, rh] of rects) {
    const x0 = Math.max(0, rx)
    const y0 = Math.max(0, ry)
    const x1 = Math.min(w, rx + rw)
    const y1 = Math.min(h, ry + rh)
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) rgba.set(MASK_COLOR, (y * w + x) * 4)
  }
}

export async function diffImages(
  a: Uint8Array,
  b: Uint8Array,
  opts: { masks?: Rect[]; threshold?: number } = {},
): Promise<PixelDiff> {
  const [ra, rb] = await Promise.all([decode(a), decode(b)])
  const w = Math.max(ra.width, rb.width)
  const h = Math.max(ra.height, rb.height)
  const sizeChanged = ra.width !== rb.width || ra.height !== rb.height
  const A = pad(ra, w, h)
  const B = pad(rb, w, h)
  const masks = opts.masks ?? []
  // Masks are painted in one solid color in both images, so they never differ and never match
  // anything else in the moved search.
  paint(A, w, h, masks)
  const shown = masks.length ? new Uint8Array(B) : B // the highlight shows B as it was
  paint(B, w, h, masks)

  const out = new Uint8Array(w * h * 4)
  pixelmatch(A, B, out, w, h, {
    threshold: opts.threshold ?? 0.12,
    includeAA: false,
    diffMask: true,
  })
  const changedPx = new Uint8Array(w * h)
  let count = 0
  for (let i = 0; i < changedPx.length; i++) {
    const x = i % w
    const y = (i / w) | 0
    // Outside either image is changed whatever the colors: the strip only one image has.
    const outside = x >= ra.width || y >= ra.height || x >= rb.width || y >= rb.height
    if (outside || (out[i * 4 + 3] as number) > 0) {
      changedPx[i] = 1
      count++
    }
  }
  const changedRatio = count / (w * h)

  const regions = groupRegions(changedPx, w, h)
  const { changed, moved } =
    regions.length === 0 || changedRatio > 0.5
      ? { changed: regions, moved: [] as Moved[] }
      : findMoves(regions, grayOf(A, w, h), grayOf(B, w, h), w, h)

  return {
    sizeA: [ra.width, ra.height],
    sizeB: [rb.width, rb.height],
    sizeChanged,
    changedRatio: Math.round(changedRatio * 1e6) / 1e6,
    changed,
    moved,
    highlight: await highlight(shown, w, h, masks, changed, moved),
  }
}

/** B dimmed (masks darker), changed regions boxed in red, moves drawn as blue arrows from the old spot. */
async function highlight(
  b: Uint8Array,
  w: number,
  h: number,
  masks: Rect[],
  changed: Rect[],
  moved: Moved[],
): Promise<Uint8Array> {
  const line = Math.max(2, Math.round(w / 300))
  const rect = (r: Rect, color: string, dash = '') =>
    `<rect x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}" fill="none" stroke="${color}" stroke-width="${line}"${dash}/>`
  const center = (r: Rect) => [r[0] + r[2] / 2, r[1] + r[3] / 2] as const
  const parts = [`<rect width="${w}" height="${h}" fill="black" fill-opacity="0.45"/>`]
  for (const r of masks)
    // not compared: darker still
    parts.push(
      `<rect x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}" fill="black" fill-opacity="0.5"/>`,
    )
  for (const r of changed) parts.push(rect(r, '#ff2d2d'))
  for (const m of moved) {
    const [x1, y1] = center(m.from)
    const [x2, y2] = center(m.to)
    parts.push(rect(m.from, '#3d8bff', ` stroke-dasharray="${line * 3} ${line * 2}"`))
    parts.push(rect(m.to, '#3d8bff'))
    parts.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#3d8bff" stroke-width="${line}" marker-end="url(#head)"/>`,
    )
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><marker id="head" markerWidth="4" markerHeight="4" refX="3" refY="2" orient="auto"><path d="M0,0 L4,2 L0,4 z" fill="#3d8bff"/></marker></defs>${parts.join('')}</svg>`
  const webp = await sharp(b, { raw: { width: w, height: h, channels: 4 } })
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .webp({ lossless: true })
    .toBuffer()
  return new Uint8Array(webp.buffer, webp.byteOffset, webp.length)
}
