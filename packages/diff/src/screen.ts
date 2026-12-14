// One screen's full diff: pixels with both captures' masks, the tree diff, and sentences for
// people and agents.

import type { ElementNode } from '@trazo/provider-api'
import sharp from 'sharp'
import { imageSize, scaleOf, toPixels } from './masks.ts'
import { diffImages, type PixelDiff } from './pixels.ts'
import { intersection, type Rect } from './regions.ts'
import { diffTreesPlaced, flatten, isPhone, sentence, systemBars, type TreeChange } from './tree.ts'

/** One named capture of a screen; `image` and `tree` are object hashes in the store. */
export interface ScreenCapture {
  target: string
  screen: string
  image: string
  tree: string
  masks: Rect[] // image pixels
  replaces: string[]
  /** ios, android or web (a site's steps are web): the status bar rules are for phones only. */
  platform: string
}

export interface ScreenDiff {
  pixels: PixelDiff
  tree: TreeChange[]
  sentences: string[]
}

export type Load = (hash: string) => Promise<Uint8Array>

export async function loadTree(load: Load, hash: string): Promise<ElementNode> {
  return JSON.parse(new TextDecoder().decode(await load(hash))) as ElementNode
}

const way = (dx: number, dy: number, unit = '') =>
  [
    dy > 0 ? `down ${dy}${unit}` : dy < 0 ? `up ${-dy}${unit}` : '',
    dx > 0 ? `right ${dx}${unit}` : dx < 0 ? `left ${-dx}${unit}` : '',
  ]
    .filter(Boolean)
    .join(' and ')

/** The named node whose pixel rectangle best covers the region, as "button review-send". */
function nodeAt(
  tree: ElementNode,
  scale: number | undefined,
  region: Rect,
  phone: boolean,
): string | undefined {
  if (scale === undefined) return undefined
  let best: { label: string; iou: number } | undefined
  const flat = flatten(tree, phone)
  // A node as big as the screen (the app's own window, on iOS) names nothing.
  const area = (f: (typeof flat)[number]) => (f.bounds ? f.bounds[2] * f.bounds[3] : 0)
  const screenArea = Math.max(0, ...flat.map(area))
  for (const f of flat) {
    if (!f.bounds || area(f) >= 0.8 * screenArea) continue
    const r = toPixels(f.bounds, scale)
    const inter = intersection(r, region)
    if (!inter) continue
    const iou = inter / (r[2] * r[3] + region[2] * region[3] - inter)
    if (!best || iou > best.iou) {
      const name = f.id ?? (f.text === undefined ? undefined : `"${f.text}"`)
      if (name !== undefined) best = { label: `${f.role} ${name}`, iou }
    }
  }
  return best?.label
}

/** The most common color (16 levels per channel) inside a rectangle, averaged; undefined if empty. */
async function dominant(
  png: Uint8Array,
  r: Rect,
  size: [number, number],
): Promise<[number, number, number] | undefined> {
  const left = Math.max(0, r[0])
  const top = Math.max(0, r[1])
  const width = Math.min(size[0], r[0] + r[2]) - left
  const height = Math.min(size[1], r[1] + r[3]) - top
  if (width <= 0 || height <= 0) return undefined
  const px = await sharp(png).extract({ left, top, width, height }).removeAlpha().raw().toBuffer()
  const buckets = new Map<number, number[]>()
  for (let i = 0; i < px.length; i += 3) {
    const [cr, cg, cb] = [px[i] as number, px[i + 1] as number, px[i + 2] as number]
    const key = ((cr >> 4) << 8) | ((cg >> 4) << 4) | (cb >> 4)
    const s = buckets.get(key) ?? [0, 0, 0, 0]
    s[0] = (s[0] as number) + cr
    s[1] = (s[1] as number) + cg
    s[2] = (s[2] as number) + cb
    s[3] = (s[3] as number) + 1
    buckets.set(key, s)
  }
  let top1: number[] | undefined
  for (const s of buckets.values()) if (!top1 || (s[3] as number) > (top1[3] as number)) top1 = s
  if (!top1) return undefined
  const n = top1[3] as number
  return [(top1[0] as number) / n, (top1[1] as number) / n, (top1[2] as number) / n]
}

const COLOR_DISTANCE = 40

export async function diffScreen(
  a: ScreenCapture,
  b: ScreenCapture,
  load: Load,
): Promise<ScreenDiff> {
  const [imageA, imageB, treeA, treeB] = await Promise.all([
    load(a.image),
    load(b.image),
    loadTree(load, a.tree),
    loadTree(load, b.tree),
  ])
  const phone = isPhone(b.platform)
  const scaleA = scaleOf(treeA, imageSize(imageA)?.[0] ?? 0)
  const scaleB = scaleOf(treeB, imageSize(imageB)?.[0] ?? 0)
  const px = (r: Rect | undefined, scale: number | undefined) =>
    r && scale !== undefined ? [toPixels(r, scale)] : []
  // The status bar is masked too: its pixels are the system's.
  const bars = [
    ...systemBars(treeA, phone).flatMap((r) => px(r, scaleA)),
    ...systemBars(treeB, phone).flatMap((r) => px(r, scaleB)),
  ]
  const masks = [...a.masks, ...b.masks, ...bars]
  const pixels = await diffImages(imageA, imageB, { masks })
  const placed = diffTreesPlaced(treeA, treeB, phone)
  // A node under a mask (v4's chat time) says nothing either: its text changes on every run. A
  // node without bounds (a web text run beside an element) is where its nearest ancestor with
  // bounds is: under a mask when that ancestor is.
  const inside = (r: Rect) => masks.some((m) => intersection(m, r) >= r[2] * r[3] * 0.9)
  placed.changes = placed.changes.filter((c) => {
    const rects = [...px(c.a ?? c.inA, scaleA), ...px(c.b ?? c.inB, scaleB)]
    return rects.length === 0 || !rects.every(inside)
  })

  // Pixel rectangles that a tree change explains.
  const explained = placed.changes.flatMap((c) => [...px(c.a, scaleA), ...px(c.b, scaleB)])
  const covered = (r: Rect, by: Rect[]) => by.some((e) => intersection(e, r) > 0)

  const sentences: string[] = []
  for (const c of placed.changes) {
    sentences.push(sentence(c.change))
    // A text change explains the pixels of its node, but not a new color under the text (v3's
    // button that turned green): compare the node's main color before and after.
    if (c.change.kind !== 'text' || scaleA === undefined || scaleB === undefined || !c.a || !c.b)
      continue
    const rb = toPixels(c.b, scaleB)
    const [ca, cb] = await Promise.all([
      dominant(imageA, toPixels(c.a, scaleA), pixels.sizeA),
      dominant(imageB, rb, pixels.sizeB),
    ])
    if (!ca || !cb || Math.hypot(ca[0] - cb[0], ca[1] - cb[1], ca[2] - cb[2]) < COLOR_DISTANCE)
      continue
    if (!pixels.changed.some((r) => intersection(r, rb) > 0)) continue
    const { role, id, to } = c.change
    sentences.push(`looks different: ${role} ${id ?? `"${to}"`}`)
  }
  if (pixels.sizeChanged) {
    const [wa, ha] = pixels.sizeA
    const [wb, hb] = pixels.sizeB
    sentences.push(`The screenshot size changed from ${wa}×${ha} to ${wb}×${hb}.`)
  }

  // Content that moved together with its neighbors (pushed down by an insert, or scrolled): one
  // line per shift that the pixels show, instead of one line per region.
  const shifts = new Map<string, { dx: number; dy: number; n: number; rects: Rect[] }>()
  for (const s of placed.shifted) {
    const dx = s.b[0] - s.a[0]
    const dy = s.b[1] - s.a[1]
    const key = `${dx},${dy}`
    const entry = shifts.get(key) ?? { dx, dy, n: 0, rects: [] }
    entry.n++
    entry.rects.push(...px(s.a, scaleA), ...px(s.b, scaleB))
    shifts.set(key, entry)
  }
  const regions = [...pixels.changed, ...pixels.moved.flatMap((m) => [m.from, m.to])]
  for (const s of shifts.values()) {
    if (!regions.some((r) => covered(r, s.rects))) continue
    sentences.push(`${s.n} element${s.n === 1 ? '' : 's'} shifted ${way(s.dx, s.dy)} together`)
    explained.push(...s.rects)
  }

  // The strip only the larger screenshot has is what the size sentence says.
  const common = [
    Math.min(pixels.sizeA[0], pixels.sizeB[0]),
    Math.min(pixels.sizeA[1], pixels.sizeB[1]),
  ] as const
  const inStrip = (r: Rect) => r[0] >= common[0] || r[1] >= common[1]
  for (const r of pixels.changed) {
    if (covered(r, explained) || (pixels.sizeChanged && inStrip(r))) continue
    const label = nodeAt(treeB, scaleB, r, phone) ?? nodeAt(treeA, scaleA, r, phone)
    sentences.push(label ? `looks different: ${label}` : `something changed at ${r[0]},${r[1]}`)
  }
  for (const m of pixels.moved) {
    if (covered(m.from, explained) || covered(m.to, explained)) continue
    const label = nodeAt(treeB, scaleB, m.to, phone)
    const shift = way(m.dx, m.dy, ' px')
    sentences.push(
      label
        ? `moved ${shift}: ${label}`
        : `something moved ${shift} from ${m.from[0]},${m.from[1]}`,
    )
  }
  // One line per thing: a label hit by several regions is said once, with how many.
  const counts = new Map<string, number>()
  for (const s of sentences) counts.set(s, (counts.get(s) ?? 0) + 1)
  const said = [...counts].map(([s, n]) => (n > 1 ? `${s} (${n} places)` : s))
  return { pixels, tree: placed.changes.map((c) => c.change), sentences: said }
}
