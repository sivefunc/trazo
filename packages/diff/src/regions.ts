// Changed pixels to rectangles, and the search that tells a moved region from a changed one
// (spec 6.6). Pure: raw pixels in, rectangles out.

export type Rect = [x: number, y: number, w: number, h: number] // image pixels

export interface Moved {
  from: Rect
  to: Rect
  dx: number
  dy: number
  score: number
}

// Starting values from spec 6.6, to be tuned on the sample.
const CELL = 8
const MERGE_GAP = 12
const MIN_AREA = 60
const SEARCH = 90
const MIN_SCORE = 0.88
const MIN_GAIN = 0.12
const MIN_SHIFT = 4
const MARGIN = 4 // context around a region, so a flat box still has edges to match
const MAX_COARSE = 40000 // template pixels at the coarse level; larger regions are downscaled more

/**
 * `changed` has one byte per pixel (non-zero = changed). Changed pixels go into 8 px cells,
 * touching cells into groups, groups into their tight bounding boxes; boxes closer than 12 px are
 * merged, and boxes under 60 px² are dropped.
 */
export function groupRegions(changed: Uint8Array, width: number, height: number): Rect[] {
  const cw = Math.ceil(width / CELL)
  const ch = Math.ceil(height / CELL)
  // Per cell, the tight box of its changed pixels: x0, y0, x1, y1 (exclusive); x0 = -1 when empty.
  const box = new Int32Array(cw * ch * 4).fill(-1)
  for (let y = 0; y < height; y++) {
    const row = y * width
    const cy = (y / CELL) | 0
    for (let x = 0; x < width; x++) {
      if (!changed[row + x]) continue
      const c = (cy * cw + ((x / CELL) | 0)) * 4
      if (box[c] === -1) {
        box[c] = x
        box[c + 1] = y
        box[c + 2] = x + 1
        box[c + 3] = y + 1
      } else {
        if (x < (box[c] as number)) box[c] = x
        if (x + 1 > (box[c + 2] as number)) box[c + 2] = x + 1
        box[c + 3] = y + 1
      }
    }
  }

  // Connected cells, 8 neighbors.
  const seen = new Uint8Array(cw * ch)
  let rects: Rect[] = []
  const stack: number[] = []
  for (let start = 0; start < cw * ch; start++) {
    if (seen[start] || box[start * 4] === -1) continue
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    stack.push(start)
    seen[start] = 1
    while (stack.length) {
      const c = stack.pop() as number
      x0 = Math.min(x0, box[c * 4] as number)
      y0 = Math.min(y0, box[c * 4 + 1] as number)
      x1 = Math.max(x1, box[c * 4 + 2] as number)
      y1 = Math.max(y1, box[c * 4 + 3] as number)
      const cx = c % cw
      const cy = (c / cw) | 0
      for (let ny = cy - 1; ny <= cy + 1; ny++) {
        for (let nx = cx - 1; nx <= cx + 1; nx++) {
          if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue
          const n = ny * cw + nx
          if (seen[n] || box[n * 4] === -1) continue
          seen[n] = 1
          stack.push(n)
        }
      }
    }
    rects.push([x0, y0, x1 - x0, y1 - y0])
  }

  rects = mergeClose(rects, MERGE_GAP)
  return rects.filter((r) => r[2] * r[3] >= MIN_AREA).sort((a, b) => a[1] - b[1] || a[0] - b[0])
}

function gap(a: Rect, b: Rect): [number, number] {
  const gx = Math.max(0, Math.max(a[0], b[0]) - Math.min(a[0] + a[2], b[0] + b[2]))
  const gy = Math.max(0, Math.max(a[1], b[1]) - Math.min(a[1] + a[3], b[1] + b[3]))
  return [gx, gy]
}

export function union(a: Rect, b: Rect): Rect {
  const x0 = Math.min(a[0], b[0])
  const y0 = Math.min(a[1], b[1])
  return [x0, y0, Math.max(a[0] + a[2], b[0] + b[2]) - x0, Math.max(a[1] + a[3], b[1] + b[3]) - y0]
}

export function intersection(a: Rect, b: Rect): number {
  const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])
  const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1])
  return w > 0 && h > 0 ? w * h : 0
}

function mergeClose(rects: Rect[], within: number): Rect[] {
  const out = [...rects]
  let merged = true
  while (merged) {
    merged = false
    for (let i = 0; i < out.length && !merged; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const [gx, gy] = gap(out[i] as Rect, out[j] as Rect)
        if (gx < within && gy < within) {
          out[i] = union(out[i] as Rect, out[j] as Rect)
          out.splice(j, 1)
          merged = true
          break
        }
      }
    }
  }
  return out
}

/** Luminance, 0..255, of RGBA pixels composited over black. */
export function grayOf(rgba: Uint8Array, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height)
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const a = (rgba[p + 3] as number) / 255
    out[i] =
      (0.299 * (rgba[p] as number) +
        0.587 * (rgba[p + 1] as number) +
        0.114 * (rgba[p + 2] as number)) *
      a
  }
  return out
}

interface Plane {
  px: Float32Array
  w: number
  h: number
  sum: Float64Array // integral image, (w + 1) × (h + 1)
  sq: Float64Array
}

function plane(px: Float32Array, w: number, h: number): Plane {
  const sum = new Float64Array((w + 1) * (h + 1))
  const sq = new Float64Array((w + 1) * (h + 1))
  for (let y = 0; y < h; y++) {
    let rs = 0
    let rq = 0
    for (let x = 0; x < w; x++) {
      const v = px[y * w + x] as number
      rs += v
      rq += v * v
      const i = (y + 1) * (w + 1) + x + 1
      sum[i] = (sum[i - w - 1] as number) + rs
      sq[i] = (sq[i - w - 1] as number) + rq
    }
  }
  return { px, w, h, sum, sq }
}

function boxSum(t: Float64Array, w: number, x: number, y: number, rw: number, rh: number): number {
  const W = w + 1
  return (
    (t[(y + rh) * W + x + rw] as number) -
    (t[y * W + x + rw] as number) -
    (t[(y + rh) * W + x] as number) +
    (t[y * W + x] as number)
  )
}

function downscale(
  p: Float32Array,
  w: number,
  h: number,
  f: number,
): [Float32Array, number, number] {
  const dw = Math.floor(w / f)
  const dh = Math.floor(h / f)
  const out = new Float32Array(dw * dh)
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      let s = 0
      for (let yy = 0; yy < f; yy++)
        for (let xx = 0; xx < f; xx++) s += p[(y * f + yy) * w + x * f + xx] as number
      out[y * dw + x] = s / (f * f)
    }
  }
  return [out, dw, dh]
}

/** A template: the pixels of A at a rectangle, centered, with its norm. */
interface Template {
  x: number
  y: number
  w: number
  h: number
  v: Float32Array // pixel minus mean
  norm: number // sqrt(sum v²)
}

function template(p: Plane, r: Rect): Template {
  const [x, y, w, h] = r
  const n = w * h
  const mean = boxSum(p.sum, p.w, x, y, w, h) / n
  const v = new Float32Array(n)
  let ss = 0
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const d = (p.px[(y + j) * p.w + x + i] as number) - mean
      v[j * w + i] = d
      ss += d * d
    }
  }
  return { x, y, w, h, v, norm: Math.sqrt(ss) }
}

/** Normalized cross-correlation of the template with B at (x, y); 0 when either side is flat. */
function ncc(t: Template, b: Plane, x: number, y: number): number {
  if (x < 0 || y < 0 || x + t.w > b.w || y + t.h > b.h) return -1
  const n = t.w * t.h
  const s = boxSum(b.sum, b.w, x, y, t.w, t.h)
  const q = boxSum(b.sq, b.w, x, y, t.w, t.h)
  const varB = q - (s * s) / n
  if (t.norm < 1e-6 || varB < 1e-6) return 0
  let cross = 0
  for (let j = 0; j < t.h; j++) {
    const tr = j * t.w
    const br = (y + j) * b.w + x
    for (let i = 0; i < t.w; i++) cross += (t.v[tr + i] as number) * (b.px[br + i] as number)
  }
  return cross / (t.norm * Math.sqrt(varB))
}

function clip(r: Rect, w: number, h: number): Rect {
  const x0 = Math.max(0, r[0])
  const y0 = Math.max(0, r[1])
  return [x0, y0, Math.min(w, r[0] + r[2]) - x0, Math.min(h, r[1] + r[3]) - y0]
}

/**
 * For each region, A's pixels there are searched for in B within ±90 px (first at a coarse scale,
 * then refined at full size). A region is moved when the best match scores at least 0.88, beats
 * staying in place by 0.12 and is at least 4 px away; a changed region that lies on a moved
 * region's new spot is the same move, so it is dropped.
 */
export function findMoves(
  regions: Rect[],
  grayA: Float32Array,
  grayB: Float32Array,
  width: number,
  height: number,
): { changed: Rect[]; moved: Moved[] } {
  const A = plane(grayA, width, height)
  const B = plane(grayB, width, height)
  const coarse = new Map<number, [Plane, Plane]>()
  const level = (f: number): [Plane, Plane] => {
    let l = coarse.get(f)
    if (!l) {
      const [a, aw, ah] = downscale(grayA, width, height, f)
      const [b] = downscale(grayB, width, height, f)
      l = [plane(a, aw, ah), plane(b, aw, ah)]
      coarse.set(f, l)
    }
    return l
  }

  const moved: Moved[] = []
  const stay: Rect[] = []
  for (const region of regions) {
    const r = clip(
      [region[0] - MARGIN, region[1] - MARGIN, region[2] + 2 * MARGIN, region[3] + 2 * MARGIN],
      width,
      height,
    )
    const full = template(A, r)
    const inPlace = ncc(full, B, r[0], r[1])

    let f = 2
    while ((r[2] / f) * (r[3] / f) > MAX_COARSE) f *= 2
    const [cA, cB] = level(f)
    const cr: Rect = [
      Math.floor(r[0] / f),
      Math.floor(r[1] / f),
      Math.floor(r[2] / f),
      Math.floor(r[3] / f),
    ]
    let bx = 0
    let by = 0
    if (cr[2] >= 2 && cr[3] >= 2) {
      const ct = template(cA, cr)
      const range = Math.ceil(SEARCH / f)
      let best = -Infinity
      for (let dy = -range; dy <= range; dy++) {
        for (let dx = -range; dx <= range; dx++) {
          const s = ncc(ct, cB, cr[0] + dx, cr[1] + dy)
          if (s > best) {
            best = s
            bx = dx * f
            by = dy * f
          }
        }
      }
    }
    let score = -Infinity
    let sx = 0
    let sy = 0
    for (let dy = by - f; dy <= by + f; dy++) {
      for (let dx = bx - f; dx <= bx + f; dx++) {
        if (Math.abs(dx) > SEARCH || Math.abs(dy) > SEARCH) continue
        const s = ncc(full, B, r[0] + dx, r[1] + dy)
        if (s > score) {
          score = s
          sx = dx
          sy = dy
        }
      }
    }
    if (score >= MIN_SCORE && score - inPlace >= MIN_GAIN && Math.hypot(sx, sy) >= MIN_SHIFT) {
      const to: Rect = [region[0] + sx, region[1] + sy, region[2], region[3]]
      moved.push({ from: region, to, dx: sx, dy: sy, score: round(score) })
    } else stay.push(region)
  }

  const changed = stay.filter((c) => !moved.some((m) => intersection(c, m.to) >= 0.5 * c[2] * c[3]))
  return { changed, moved }
}

const round = (n: number) => Math.round(n * 1000) / 1000
