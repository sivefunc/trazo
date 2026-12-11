// Whether an iOS notification banner is on the screen, from two screenshots: the banner is not in
// the tree Maestro reads, but it is in the device's own screenshot (seen 2026-12-10, iOS 27.2).
import sharp from 'sharp'

/**
 * The part of the screen a banner drops into: under the status bar, from 6 % to 16 % of the
 * height, without the outer 8 % on each side. Raw RGB, three bytes a pixel.
 */
export async function bannerBand(png: Uint8Array): Promise<Uint8Array> {
  const image = sharp(png)
  const { width = 0, height = 0 } = await image.metadata()
  const left = Math.round(width * 0.08)
  const top = Math.round(height * 0.06)
  const region = {
    left,
    top,
    width: Math.max(1, width - 2 * left),
    height: Math.max(1, Math.round(height * 0.1)),
  }
  return new Uint8Array(await image.extract(region).removeAlpha().raw().toBuffer())
}

/** How much a channel may move and still count as the same pixel (compression, a blinking caret). */
const SAME = 24

/** The share of the band's pixels that changed between two bands; 1 when they cannot be compared. */
export function bandChange(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length || a.length < 3) return 1
  let changed = 0
  for (let i = 0; i + 2 < a.length; i += 3) {
    const moved =
      Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > SAME ||
      Math.abs((a[i + 1] ?? 0) - (b[i + 1] ?? 0)) > SAME ||
      Math.abs((a[i + 2] ?? 0) - (b[i + 2] ?? 0)) > SAME
    if (moved) changed++
  }
  return changed / Math.floor(a.length / 3)
}
