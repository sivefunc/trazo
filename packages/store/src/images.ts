// Images in the store: screenshots, and the diffs' highlight images. One is named by the SHA-256 of
// the PNG it came as, and kept as lossless WebP: the same pixels in about a quarter of the bytes.
// The name does not depend on the encoder, so the same screenshot has the same name whatever
// version wrote it, and a store from before WebP keeps its names (`<hash>.png` is still read).

import { createHash } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import sharp from 'sharp'
import { objectPath, writeObject } from './objects.ts'

/** The image's file: `<hash>.webp`, or `<hash>.png` when the store has that one only. */
export function imagePath(dir: string, hash: string): string {
  const webp = objectPath(dir, hash, 'webp')
  const png = objectPath(dir, hash, 'png')
  return !existsSync(webp) && existsSync(png) ? png : webp
}

/** The longest side a WebP can have. */
const WEBP_MAX = 16383

/**
 * Must this PNG stay one? WebP holds no side over 16383 px (a capture of a very tall viewport) and
 * 8 bits per channel, and the encoder turns a color profile into sRGB.
 */
function onlyPng(png: Uint8Array): boolean {
  const v = new DataView(png.buffer, png.byteOffset, png.length)
  if (v.byteLength < 33 || v.getUint32(0) !== 0x89504e47) return false // no PNG: the encoder says so
  if (Math.max(v.getUint32(16), v.getUint32(20)) > WEBP_MAX || v.getUint8(24) > 8) return true
  // Chunk by chunk (length, type, data, checksum): a profile (iCCP) comes before the pixels (IDAT).
  for (let at = 8; at + 8 <= v.byteLength; at += 12 + v.getUint32(at)) {
    const type = v.getUint32(at + 4)
    if (type === 0x69434350) return true
    if (type === 0x49444154) return false
  }
  return false
}

/** An image as lossless WebP. */
async function toWebp(image: Uint8Array): Promise<Uint8Array> {
  const b = await sharp(image).webp({ lossless: true, exact: true }).toBuffer()
  return new Uint8Array(b.buffer, b.byteOffset, b.length)
}

/** Keeps a PNG unless the store has it already, in either format; returns its name. */
export async function putImage(dir: string, png: Uint8Array): Promise<string> {
  const hash = createHash('sha256').update(png).digest('hex')
  if (existsSync(imagePath(dir, hash))) return hash
  if (onlyPng(png)) writeObject(objectPath(dir, hash, 'png'), png)
  else writeObject(objectPath(dir, hash, 'webp'), await toWebp(png))
  return hash
}

/**
 * Keeps a PNG at once and its WebP later, so a run's next step does not wait for the encoder
 * (about 1 s for an iPhone screenshot). The PNG is on disk when this returns: a reader finds it
 * through `imagePath`, and a run killed before the end keeps it, as a store from before WebP does.
 * `done` writes the WebP (true when it did; if the encoder fails, the PNG stays). The PNG is left
 * for `dropPng`, once the run is over: a reader that took its path a moment before still finds it.
 */
export function keepImage(
  dir: string,
  png: Uint8Array,
): { hash: string; done?: () => Promise<boolean> } {
  const hash = createHash('sha256').update(png).digest('hex')
  if (existsSync(imagePath(dir, hash))) return { hash }
  writeObject(objectPath(dir, hash, 'png'), png)
  if (onlyPng(png)) return { hash }
  const done = async () => {
    try {
      writeObject(objectPath(dir, hash, 'webp'), await toWebp(png))
      return true
    } catch {
      return false // the PNG stays: the same pixels, only bigger
    }
  }
  return { hash, done }
}

/** Removes the PNG of an image whose WebP is there (`keepImage`). */
export function dropPng(dir: string, hash: string): void {
  if (existsSync(objectPath(dir, hash, 'webp')))
    rmSync(objectPath(dir, hash, 'png'), { force: true })
}

const pixels = (image: Uint8Array) =>
  sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true })

/**
 * A stored PNG's WebP, once its pixels were read back and are the same; undefined when they are
 * not, or when it must stay a PNG. For stores from before WebP (`scripts/png-to-webp.ts`).
 */
export async function webpOf(png: Uint8Array): Promise<Uint8Array | undefined> {
  if (onlyPng(png)) return undefined
  const webp = await toWebp(png)
  const [a, b] = await Promise.all([pixels(png), pixels(webp)])
  return a.info.width === b.info.width && a.data.equals(b.data) ? webp : undefined
}
