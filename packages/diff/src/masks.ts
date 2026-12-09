// Mask rectangles in image pixels, from a step's `mask:` entries and the tree captured with it.
// Pure and without image code, so the runner can import it on its own (`@trazo/diff/masks`).
//
// Tree bounds are in points on iOS, pixels on Android and CSS pixels on web, while screenshots are
// in device pixels: every rectangle is scaled by `image width / screen width`.

import type { MaskItem } from '@trazo/format'
import { type ElementNode, findAllBy } from '@trazo/provider-api'
import type { Rect } from './regions.ts'

export type MaskSpec = MaskItem

/** The width in a PNG's header; 0 when the bytes are not a PNG. */
export function pngWidth(png: Uint8Array): number {
  if (png.length < 24 || png[0] !== 0x89 || png[1] !== 0x50) return 0
  return new DataView(png.buffer, png.byteOffset, png.length).getUint32(16)
}

/** The first node, depth first, that has bounds. */
function rootBounds(tree: ElementNode): NonNullable<ElementNode['bounds']> | undefined {
  if (tree.bounds) return tree.bounds
  for (const c of tree.children) {
    const b = rootBounds(c)
    if (b) return b
  }
  return undefined
}

/**
 * Image pixels per tree unit, or undefined when the tree has no usable bounds. The screen's width
 * is the root's, but a web tree captured before the root kept the viewport can start at a centered
 * column (a site at 1440 whose content is 1008 wide at x 216): device scales are whole numbers, so
 * the first of its centered page width, its right edge, and its own width that gives one wins. The
 * page width goes first: at 2× a 960 column at x 240 of a 1440 page is 2880 / 960 = 3, also whole.
 * A root at x 0 (every phone tree, and web trees that keep the viewport) is the same in all three.
 */
export function scaleOf(tree: ElementNode, imageWidth: number): number | undefined {
  const root = rootBounds(tree)
  if (!root || root[2] <= 0 || imageWidth <= 0) return undefined
  const [x, , w] = root
  for (const width of [2 * x + w, x + w, w]) {
    const r = imageWidth / width
    if (Math.round(r) >= 1 && Math.abs(r - Math.round(r)) < 0.01) return r
  }
  return imageWidth / w
}

/** Tree units to image pixels, rounded outward. */
export function toPixels(bounds: Rect, scale: number): Rect {
  const [x, y, w, h] = bounds
  const x0 = Math.floor(x * scale)
  const y0 = Math.floor(y * scale)
  return [x0, y0, Math.ceil((x + w) * scale) - x0, Math.ceil((y + h) * scale) - y0]
}

/**
 * Each entry is a selector, which masks every element it matches in the tree (a list repeats its
 * ids: each row's time), or a `rect` in the tree's units. A selector that is not found, or a node
 * without bounds, gives no rectangle and no error.
 */
export function maskRects(tree: ElementNode, imageWidth: number, selectors: MaskSpec[]): Rect[] {
  const scale = scaleOf(tree, imageWidth)
  if (scale === undefined) return []
  const out: Rect[] = []
  for (const item of selectors) {
    const all =
      typeof item === 'object' && 'rect' in item
        ? [item.rect]
        : findAllBy(tree, item).map((n) => n.bounds)
    for (const bounds of all) {
      if (!bounds || bounds[2] <= 0 || bounds[3] <= 0) continue
      out.push(toPixels(bounds, scale))
    }
  }
  return out
}
