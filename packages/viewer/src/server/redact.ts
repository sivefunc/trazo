// `trazo publish` with `redact:` rules (spec 6.9): the text a rule names is painted over in the
// published screenshots, and replaced with `█` in the published model. The store keeps the
// originals; `trazo serve` shows them as they are.
//
// Where a match is on the screenshot comes from the capture's element tree: the element whose own
// text matches, in image pixels. On one line, only the matched characters are covered: the line's
// ink is split into words at its widest gaps, and the characters are placed within their word in
// proportion. When that cannot be trusted (several lines, words that do not line up, a run of
// text without bounds whose place is unclear) the whole element is covered.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { diffImages } from '@trazo/diff'
import { scaleOf, toPixels } from '@trazo/diff/masks'
import type { RedactRule } from '@trazo/format'
import { BUSY_MS, imagePath, objectPath } from '@trazo/store'
import sharp from 'sharp'
import type { Landmark, Model } from '../model/types.ts'

type Rect = [number, number, number, number]

/** The element tree as the store keeps it. */
export interface TreeNode {
  role: string
  text?: string
  id?: string
  bounds?: Rect
  children: TreeNode[]
}

/** An image as RGBA pixels. */
export interface Pixels {
  data: Uint8Array
  width: number
  height: number
}

/** The character every hidden character becomes in the published model. */
export const BLOCK = '█'

/** A screen's rules, as regular expressions; empty when none names it. */
export function rulesFor(rules: RedactRule[], screen: string): RegExp[] {
  const cut = screen.indexOf('/')
  const target = screen.slice(0, cut)
  const name = screen.slice(cut + 1)
  return rules
    .filter((r) => r.target === target && (!r.screens || r.screens.includes(name)))
    .map((r) => new RegExp(r.text, 'g'))
}

/** Every match of the expressions in the text, as merged `[start, end)` character ranges. */
export function matchRanges(text: string, res: RegExp[]): [number, number][] {
  const found: [number, number][] = []
  for (const re of res) {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)
    for (const m of text.matchAll(g))
      if (m[0].length > 0) found.push([m.index, m.index + m[0].length])
  }
  found.sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  for (const r of found) {
    const last = out.at(-1)
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else out.push([r[0], r[1]])
  }
  return out
}

/** The text with every match replaced by as many `█`. */
export function redactText(text: string, res: RegExp[]): string {
  const ranges = matchRanges(text, res)
  if (ranges.length === 0) return text
  let out = ''
  let at = 0
  for (const [s, e] of ranges) {
    out += text.slice(at, s) + BLOCK.repeat(e - s)
    at = e
  }
  return out + text.slice(at)
}

// ——— Where a match is on the screenshot ———

/** Pixels around every covered box, so antialiased edges are covered too. */
const PAD = 2
/** A pixel this far (RGB distance) from the box's main color is ink. */
const INK = 48
/** A row or column inked this much across its box is a border or a rule, not text. */
const RULE = 0.9

interface Ink {
  box: Rect // clipped to the image
  cols: number[] // inked pixels per column, borders left out
  rows: number[] // the same per row
}

function clip(r: Rect, img: Pixels): Rect | undefined {
  const x0 = Math.max(0, r[0])
  const y0 = Math.max(0, r[1])
  const x1 = Math.min(img.width, r[0] + r[2])
  const y1 = Math.min(img.height, r[1] + r[3])
  return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : undefined
}

/** Which pixels of the box differ from its main color, per row and per column. */
function inkOf(img: Pixels, r: Rect): Ink | undefined {
  const box = clip(r, img)
  if (!box) return undefined
  const [bx, by, bw, bh] = box
  const px = (x: number, y: number) => (y * img.width + x) * 4
  // The main color: the most common one at 16 levels per channel, averaged.
  const buckets = new Map<number, [number, number, number, number]>()
  for (let y = by; y < by + bh; y++)
    for (let x = bx; x < bx + bw; x++) {
      const i = px(x, y)
      const [cr, cg, cb] = [
        img.data[i] as number,
        img.data[i + 1] as number,
        img.data[i + 2] as number,
      ]
      const key = ((cr >> 4) << 8) | ((cg >> 4) << 4) | (cb >> 4)
      const s = buckets.get(key) ?? [0, 0, 0, 0]
      s[0] += cr
      s[1] += cg
      s[2] += cb
      s[3]++
      buckets.set(key, s)
    }
  let top: [number, number, number, number] = [0, 0, 0, 0]
  for (const s of buckets.values()) if (s[3] > top[3]) top = s
  const bg = [top[0] / top[3], top[1] / top[3], top[2] / top[3]]
  const ink = new Uint8Array(bw * bh)
  for (let y = 0; y < bh; y++)
    for (let x = 0; x < bw; x++) {
      const i = px(bx + x, by + y)
      const d = Math.hypot(
        (img.data[i] as number) - (bg[0] as number),
        (img.data[i + 1] as number) - (bg[1] as number),
        (img.data[i + 2] as number) - (bg[2] as number),
      )
      if (d > INK) ink[y * bw + x] = 1
    }
  // Borders and rules (a pill's outline, an underline) ink nearly a whole row or column.
  const rowAll = Array.from({ length: bh }, (_, y) =>
    ink.subarray(y * bw, (y + 1) * bw).reduce((a, b) => a + b, 0),
  )
  const ruleRow = rowAll.map((n) => n >= RULE * bw)
  const keptRows = ruleRow.filter((v) => !v).length
  const colAll = Array.from({ length: bw }, (_, x) => {
    let n = 0
    for (let y = 0; y < bh; y++) if (!ruleRow[y]) n += ink[y * bw + x] as number
    return n
  })
  const ruleCol = colAll.map((n) => keptRows > 0 && n >= RULE * keptRows)
  const cols = colAll.map((n, x) => (ruleCol[x] ? 0 : n))
  const rows = Array.from({ length: bh }, (_, y) => {
    if (ruleRow[y]) return 0
    let n = 0
    for (let x = 0; x < bw; x++) if (!ruleCol[x]) n += ink[y * bw + x] as number
    return n
  })
  return { box, cols, rows }
}

/** Runs of indices whose count is above zero: `[start, end)`. */
function runs(counts: number[]): [number, number][] {
  const out: [number, number][] = []
  let start = -1
  counts.forEach((n, i) => {
    if (n > 0 && start < 0) start = i
    if (n === 0 && start >= 0) {
      out.push([start, i])
      start = -1
    }
  })
  if (start >= 0) out.push([start, counts.length])
  return out
}

/** Bands of inked rows, a one-row gap (antialiasing) joined. */
function lines(rows: number[]): [number, number][] {
  const out: [number, number][] = []
  for (const r of runs(rows)) {
    const last = out.at(-1)
    if (last && r[0] - last[1] <= 1) last[1] = r[1]
    else out.push(r)
  }
  return out
}

const pad = (r: Rect, p: number): Rect => [r[0] - p, r[1] - p, r[2] + 2 * p, r[3] + 2 * p]

/**
 * The boxes that cover the matched characters of a text drawn on one line in `box`, or undefined
 * when the drawing does not line up with the text (then the caller covers the whole box). `text`
 * is what the box shows; `ranges`, the matched characters in it.
 */
export function placeOnLine(
  img: Pixels,
  box: Rect,
  text: string,
  ranges: [number, number][],
  p = PAD,
): Rect[] | undefined {
  const ink = inkOf(img, box)
  if (!ink) return []
  const band = lines(ink.rows)
  if (band.length === 0) return [pad(box, p)] // nothing drawn that can be read apart: all of it
  if (band.length > 1) return undefined
  const words = [...text.matchAll(/\S+/g)].map((m) => [m.index, m.index + m[0].length] as const)
  const clusters = runs(ink.cols)
  if (words.length === 0) return undefined
  // The text as drawn, and without a mark drawn before or after it (a legend's swatch, an icon)
  // as far from the text as a word is from the next. Every reading that lines up is covered: one
  // of them is the right one.
  const readings: [number, number][][] = []
  for (const [head, tail] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ] as const) {
    if (head + tail > 0 && clusters.length - head - tail < words.length) continue
    const spans = wordSpans(clusters.slice(head, clusters.length - tail), words, text)
    if (!spans) continue
    const gap = (a: number) =>
      (clusters[a + 1] as [number, number])[0] - (clusters[a] as [number, number])[1]
    const narrowest = Math.min(Number.POSITIVE_INFINITY, ...wordGaps(spans))
    if ((head && gap(0) < narrowest) || (tail && gap(clusters.length - 2) < narrowest)) continue
    readings.push(spans)
  }
  if (readings.length === 0) return undefined

  const [bx, by, , bh] = ink.box
  const out: Rect[] = []
  for (const spans of readings)
    words.forEach(([ws, we], i) => {
      const [s0, s1] = spans[i] as [number, number]
      const charW = (s1 - s0) / (we - ws)
      const extra = Math.max(p, charW / 2)
      for (const [ms, me] of ranges) {
        const a = Math.max(ms, ws)
        const b = Math.min(me, we)
        if (a >= b) continue
        const x0 = Math.max(s0 - p, s0 + (a - ws) * charW - extra)
        const x1 = Math.min(s1 + p, s0 + (b - ws) * charW + extra)
        out.push([bx + Math.floor(x0), by - p, Math.ceil(x1) - Math.floor(x0), bh + 2 * p])
      }
    })
  return out
}

/** The gaps between consecutive spans. */
const wordGaps = (spans: [number, number][]) =>
  spans.slice(1).map((s, i) => s[0] - (spans[i] as [number, number])[1])

/**
 * Each word's columns, `[start, end)` within the box, from the runs of inked columns; undefined
 * when they do not line up with the words.
 */
function wordSpans(
  clusters: [number, number][],
  words: (readonly [number, number])[],
  text: string,
): [number, number][] | undefined {
  if (clusters.length < words.length) return undefined
  // The words' gaps are the widest ones, and every one of them wider than any gap within a word.
  const gaps = clusters
    .slice(1)
    .map((c, i) => ({ i, w: c[0] - (clusters[i] as [number, number])[1] }))
  const split = [...gaps].sort((a, b) => b.w - a.w || a.i - b.i).slice(0, words.length - 1)
  const rest = gaps.filter((g) => !split.includes(g))
  if (split.length > 0 && rest.length > 0) {
    const narrowest = Math.min(...split.map((g) => g.w))
    if (narrowest <= Math.max(...rest.map((g) => g.w))) return undefined
  }
  const cuts = split.map((g) => g.i).sort((a, b) => a - b)
  const spans: [number, number][] = []
  let first = 0
  for (const c of [...cuts, clusters.length - 1]) {
    spans.push([(clusters[first] as [number, number])[0], (clusters[c] as [number, number])[1]])
    first = c + 1
  }
  // A word drawn far wider or narrower per character than the others is not that word. Marks
  // alone (a `·`, a `:`) are narrow whatever the font: they are not weighed.
  const perChar = spans.flatMap((s, i) => {
    const [ws, we] = words[i] as readonly [number, number]
    return /[\p{L}\p{N}]/u.test(text.slice(ws, we)) ? [(s[1] - s[0]) / (we - ws)] : []
  })
  const median = [...perChar].sort((a, b) => a - b)[Math.floor(perChar.length / 2)] ?? 0
  if (perChar.some((w) => w > median * 3 || w < median / 3)) return undefined
  return spans
}

/**
 * The box over all of an element's text: its inked columns, with a margin of a tenth of its
 * height for faint edges, or the whole box when nothing in it is drawn apart from the background.
 */
function allOf(img: Pixels, box: Rect, p: number): Rect {
  const ink = inkOf(img, box)
  const inked = ink ? runs(ink.cols) : []
  if (!ink || inked.length === 0) return pad(box, p)
  const [bx, by, , bh] = ink.box
  const margin = Math.max(p, Math.round(bh / 10))
  const x0 = bx + (inked[0] as [number, number])[0] - margin
  const x1 = bx + (inked.at(-1) as [number, number])[1] + margin
  return [x0, by - p, x1 - x0, bh + 2 * p]
}

/** Whether the ranges cover every character of the text but its spaces. */
function coversAll(text: string, ranges: [number, number][]): boolean {
  for (let i = 0; i < text.length; i++)
    if (!/\s/.test(text[i] as string) && !ranges.some(([s, e]) => i >= s && i < e)) return false
  return true
}

/** The boxes that hide every match of the expressions on the screenshot, from its element tree. */
export function textBoxes(tree: TreeNode, img: Pixels, res: RegExp[], p = PAD): Rect[] | undefined {
  const scale = scaleOf(tree, img.width)
  if (scale === undefined) return undefined
  const px = (b: Rect) => toPixels(b, scale)
  const out: Rect[] = []
  // Each element's own text, placed in its own box.
  const own = (n: TreeNode, ranges: [number, number][]) => {
    const box = px(n.bounds as Rect)
    if (!clip(box, img)) return
    if (coversAll(n.text as string, ranges)) return void out.push(allOf(img, box, p))
    out.push(...(placeOnLine(img, box, n.text as string, ranges, p) ?? [pad(box, p)]))
  }
  // Text without bounds (a run of text beside elements) is placed in its nearest ancestor with
  // bounds, between the elements with bounds around it; worked out once per ancestor.
  const done = new Set<TreeNode>()
  const within = (holder: TreeNode) => {
    if (done.has(holder)) return
    done.add(holder)
    type Piece = { box: Rect } | { text: string }
    const pieces: Piece[] = []
    const collect = (n: TreeNode) => {
      for (const c of n.children) {
        if (c.bounds) pieces.push({ box: px(c.bounds) })
        else {
          if (c.text) pieces.push({ text: c.text })
          collect(c)
        }
      }
    }
    collect(holder)
    const hbox = px(holder.bounds as Rect)
    if (!clip(hbox, img)) return
    const whole = () => out.push(pad(hbox, p))
    const ink = inkOf(img, hbox)
    if (!ink || lines(ink.rows).length > 1) return whole()
    // Segments: the runs between two elements with bounds, left to right.
    let left = hbox[0]
    let group: string[] = []
    const flush = (right: number) => {
      const text = group.join(' ')
      group = []
      const ranges = matchRanges(text, res)
      if (ranges.length === 0) return
      const seg: Rect = [left, hbox[1], right - left, hbox[3]]
      if (seg[2] <= 0) return void out.push(pad(hbox, p))
      if (coversAll(text, ranges)) return void out.push(allOf(img, seg, p))
      out.push(...(placeOnLine(img, seg, text, ranges, p) ?? [pad(seg, p)]))
    }
    for (const piece of pieces) {
      if ('text' in piece) {
        group.push(piece.text)
        continue
      }
      // Elements out of reading order (a reversed row): the runs' places are not known.
      if (piece.box[0] < left - p) return whole()
      flush(piece.box[0])
      left = Math.max(left, piece.box[0] + piece.box[2])
    }
    flush(hbox[0] + hbox[2])
  }
  const walk = (n: TreeNode, holder: TreeNode | undefined) => {
    const text = n.text
    if (text !== undefined) {
      const ranges = matchRanges(text, res)
      if (ranges.length > 0) {
        if (n.bounds) {
          // A label that repeats its children's text (an iOS group) is hidden through them.
          const inside = n.children.length > 0 && childrenSay(n, text, ranges, res)
          if (!inside) own(n, ranges)
        } else if (holder) within(holder)
      }
    }
    for (const c of n.children) walk(c, n.bounds ? n : holder)
  }
  walk(tree, undefined)
  return out
}

/** Whether every matched string of a parent's text is matched in its descendants' texts. */
function childrenSay(
  n: TreeNode,
  text: string,
  ranges: [number, number][],
  res: RegExp[],
): boolean {
  const said: string[] = []
  const gather = (m: TreeNode) => {
    for (const c of m.children) {
      if (c.text) for (const [s, e] of matchRanges(c.text, res)) said.push(c.text.slice(s, e))
      gather(c)
    }
  }
  gather(n)
  return ranges.every(([s, e]) => {
    const i = said.indexOf(text.slice(s, e))
    if (i < 0) return false
    said.splice(i, 1)
    return true
  })
}

/** Paints the boxes black, in place. */
export function paintBlack(img: Pixels, boxes: Rect[]): void {
  for (const r of boxes) {
    const c = clip(r, img)
    if (!c) continue
    for (let y = c[1]; y < c[1] + c[3]; y++)
      for (let x = c[0]; x < c[0] + c[2]; x++) img.data.set([0, 0, 0, 255], (y * img.width + x) * 4)
  }
}

async function decode(bytes: Uint8Array): Promise<Pixels> {
  const { data, info } = await sharp(bytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return {
    data: new Uint8Array(data.buffer, data.byteOffset, data.length),
    width: info.width,
    height: info.height,
  }
}

/** The longest side a WebP can have. */
const WEBP_MAX = 16383

/** A redacted image's file: lossless WebP as the store keeps images, PNG when WebP cannot hold it. */
async function encode(img: Pixels): Promise<{ bytes: Uint8Array; ext: 'webp' | 'png' }> {
  const s = sharp(img.data, { raw: { width: img.width, height: img.height, channels: 4 } })
  const png = Math.max(img.width, img.height) > WEBP_MAX
  const b = png
    ? await s.png().toBuffer()
    : await s.webp({ lossless: true, exact: true }).toBuffer()
  return { bytes: new Uint8Array(b.buffer, b.byteOffset, b.length), ext: png ? 'png' : 'webp' }
}

// ——— The export ———

export interface RedactedImage {
  bytes: Uint8Array
  ext: 'webp' | 'png'
}

export interface Redacted {
  model: Model
  /** The redacted images by their new names; none of them is in the store. */
  images: Map<string, RedactedImage>
  /** How many screenshots were painted over, and how many of them whole (no usable tree). */
  painted: number
  whole: number
  /** Images a rule covers that could not be read: never published, painted or not (they may show up later). */
  withheld: Set<string>
}

/**
 * An image's bytes, or undefined. Looked up again once when the read fails: a run that ends turns its PNGs
 * into WebP (`dropPng`) between the look and the read.
 */
function readImage(dir: string, hash: string): Uint8Array | undefined {
  for (let i = 0; i < 2; i++)
    try {
      return readFileSync(imagePath(dir, hash))
    } catch {}
  return undefined
}

/** What the store says about each image: the element trees and masks of the steps that took it. */
function stepsOf(dir: string): Map<string, { trees: Set<string>; masks: Rect[] }> {
  const db = new DatabaseSync(join(dir, 'store.sqlite'), { readOnly: true, timeout: BUSY_MS })
  try {
    const cols = new Set(
      (db.prepare('PRAGMA table_info(steps)').all() as { name: string }[]).map((c) => c.name),
    )
    const rows = db
      .prepare(
        `SELECT image, tree, ${cols.has('masks') ? 'masks' : 'NULL'} AS masks FROM steps WHERE image IS NOT NULL`,
      )
      .all() as unknown as { image: string; tree: string | null; masks: string | null }[]
    const out = new Map<string, { trees: Set<string>; masks: Rect[] }>()
    for (const r of rows) {
      const e = out.get(r.image) ?? { trees: new Set(), masks: [] }
      if (r.tree) e.trees.add(r.tree)
      if (r.masks) e.masks.push(...(JSON.parse(r.masks) as Rect[]))
      out.set(r.image, e)
    }
    return out
  } finally {
    db.close()
  }
}

const nameOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

/**
 * The model and images of an export with the rules applied, or undefined when no screen of the
 * model is named by a rule. Each screenshot of a named screen is painted over, under a new name;
 * the strings tied to those screens (change sentences, errors, URLs, step notes, landmarks, label
 * reasons) have their matches replaced with `█`, and those screens' element tree names are left out.
 * A highlight image of a change on such a screen is drawn again from the painted screenshots.
 */
export async function redact(
  model: Model,
  opts: { dir: string; rules: RedactRule[]; log?: (line: string) => void },
): Promise<Redacted | undefined> {
  const log = opts.log ?? (() => {})
  const cache = new Map<string, RegExp[]>()
  const resOf = (screen: string | undefined): RegExp[] => {
    if (!screen) return []
    let r = cache.get(screen)
    if (!r) {
      r = rulesFor(opts.rules, screen)
      cache.set(screen, r)
    }
    return r
  }
  if (!model.screens.some((s) => resOf(s.key).length > 0)) return undefined

  // Every image shown for a named screen, with the expressions that apply to it.
  const wanted = new Map<string, RegExp[]>()
  const want = (image: string | undefined, screens: (string | undefined)[]) => {
    if (!image) return
    const res = screens.flatMap(resOf)
    if (res.length === 0) return
    wanted.set(image, [...(wanted.get(image) ?? []), ...res])
  }
  for (const c of model.captures) want(c.image, [c.screen])
  for (const v of model.visits) for (const it of v.items) want(it.image, [it.screen])
  for (const c of model.changes) {
    const screens = [c.screen, ...(c.related ?? [])]
    want(c.before, screens)
    want(c.after, screens)
  }
  for (const a of model.accepted) want(a.image, [a.screen])

  const steps = stepsOf(opts.dir)
  for (const a of model.accepted)
    if (a.tree && wanted.has(a.image)) steps.get(a.image)?.trees.add(a.tree)
  const rename = new Map<string, string>()
  const images = new Map<string, RedactedImage>()
  const painted = new Map<string, Pixels>()
  const withheld = new Set<string>()
  let whole = 0
  for (const [hash, res] of wanted) {
    const bytes = readImage(opts.dir, hash)
    if (!bytes) {
      withheld.add(hash) // `publish` says so and leaves it out
      continue
    }
    const img = await decode(bytes)
    const trees = [...(steps.get(hash)?.trees ?? [])]
    let boxes: Rect[] | undefined = trees.length === 0 ? undefined : []
    for (const t of trees) {
      let tree: TreeNode
      try {
        tree = JSON.parse(readFileSync(objectPath(opts.dir, t, 'json'), 'utf8')) as TreeNode
      } catch {
        boxes = undefined
        break
      }
      const found = textBoxes(tree, img, res)
      if (!found) {
        boxes = undefined
        break
      }
      boxes?.push(...found)
    }
    // No element tree to find the text in: nothing of the screenshot can be shown.
    if (!boxes) {
      whole++
      boxes = [[0, 0, img.width, img.height]]
    }
    paintBlack(img, boxes)
    const file = await encode(img)
    const name = nameOf(file.bytes)
    rename.set(hash, name)
    images.set(name, file)
    painted.set(hash, img)
  }
  if (whole > 0)
    log(
      `${whole} screenshot${whole === 1 ? '' : 's'} with no usable element tree painted over whole`,
    )

  const img = (h: string | undefined) => (h === undefined ? undefined : (rename.get(h) ?? h))
  const text = (s: string | undefined, res: RegExp[]) =>
    s === undefined || res.length === 0 ? s : redactText(s, res)
  const landmark = (l: Landmark, res: RegExp[]): Landmark =>
    typeof l === 'string'
      ? redactText(l, res)
      : 'text' in l && l.text !== undefined
        ? { ...l, text: redactText(l.text, res) }
        : 'contains' in l
          ? { contains: redactText(l.contains, res) }
          : l
  const keep = <T>(o: T): T => JSON.parse(JSON.stringify(o)) as T

  const out: Model = keep(model)
  out.redacted = true
  for (const s of out.screens) {
    const res = resOf(s.key)
    if (s.landmarks && res.length > 0)
      s.landmarks.items = s.landmarks.items.map((l) => landmark(l, res))
  }
  for (const c of out.captures) {
    const res = resOf(c.screen)
    c.image = img(c.image) as string
    if (res.length === 0) continue
    delete c.tree
    if (c.error !== undefined) c.error = text(c.error, res) as string
    if (c.url !== undefined) c.url = text(c.url, res) as string
  }
  for (const v of out.visits)
    for (const it of v.items) {
      if (it.image) it.image = img(it.image) as string
      const res = resOf(it.screen)
      if (it.error !== undefined) it.error = text(it.error, res) as string
      if (it.note !== undefined) it.note = text(it.note, res) as string
    }
  for (const c of out.changes) {
    const res = [c.screen, ...(c.related ?? [])].flatMap(resOf)
    if (res.length > 0) c.sentences = c.sentences.map((s) => redactText(s, res))
    const before = c.before
    const after = c.after
    if (c.before) c.before = img(c.before) as string
    if (c.after) c.after = img(c.after) as string
    const touched = (h: string | undefined) => h !== undefined && wanted.has(h)
    if (!c.highlight || (res.length === 0 && !touched(before) && !touched(after))) continue
    // The highlight shows the later screenshot: draw it again from the painted ones.
    delete c.highlight
    if (!before || !after) continue
    const shown = async (h: string): Promise<Uint8Array | undefined> => {
      const p = painted.get(h)
      if (p) return encodePng(p)
      if (wanted.has(h)) return undefined // to be painted, and missing from the store
      return readImage(opts.dir, h)
    }
    const [pa, pb] = await Promise.all([shown(before), shown(after)])
    if (!pa || !pb) continue
    const masks = [...(steps.get(before)?.masks ?? []), ...(steps.get(after)?.masks ?? [])]
    const d = await diffImages(pa, pb, { masks })
    const file = await encode(await decode(d.highlight))
    const name = nameOf(file.bytes)
    images.set(name, file)
    c.highlight = name
  }
  for (const a of out.accepted) {
    const res = resOf(a.screen)
    a.image = img(a.image) as string
    if (res.length === 0) continue
    a.tree = ''
    if (a.note !== undefined) a.note = text(a.note, res) as string
    if (a.landmarks) a.landmarks = a.landmarks.map((l) => landmark(l, res))
  }
  for (const l of out.labels) {
    const res = resOf(l.screen)
    if (res.length > 0) l.reason = redactText(l.reason, res)
  }
  return { model: out, images, painted: painted.size, whole, withheld }
}

async function encodePng(img: Pixels): Promise<Uint8Array> {
  const b = await sharp(img.data, { raw: { width: img.width, height: img.height, channels: 4 } })
    .png()
    .toBuffer()
  return new Uint8Array(b.buffer, b.byteOffset, b.length)
}
