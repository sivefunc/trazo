// Screenshots in the store. One is named by the SHA-256 of the PNG the device gave, and kept as
// lossless WebP: the same pixels in about a quarter of the bytes. The name does not depend on the
// encoder, so the same screenshot has the same name whatever version wrote it, and a store from
// before WebP keeps its names (`<hash>.png` is still read).

import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import sharp from 'sharp'
import { objectPath, writeObject } from './objects.ts'

/** The image's file: `<hash>.webp`, or `<hash>.png` when the store has that one only. */
export function imagePath(dir: string, hash: string): string {
  const webp = objectPath(dir, hash, 'webp')
  const png = objectPath(dir, hash, 'png')
  return !existsSync(webp) && existsSync(png) ? png : webp
}

/**
 * Would WebP change this PNG? Its lossless form has 8 bits per channel, and the encoder turns a
 * color profile into sRGB. Screenshots have neither; one that does stays a PNG.
 */
function onlyPng(png: Uint8Array): boolean {
  if ((png[24] as number) > 8) return true
  const b = Buffer.from(png.buffer, png.byteOffset, png.length)
  return b.subarray(0, Math.max(0, b.indexOf('IDAT'))).includes('iCCP')
}

/** An image as lossless WebP. */
export async function toWebp(image: Uint8Array): Promise<Uint8Array> {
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

const pixels = (image: Uint8Array) =>
  sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true })

/**
 * A stored PNG's WebP, once its pixels were read back and are the same; undefined when they are
 * not, or when WebP would change it. For stores from before WebP (`scripts/png-to-webp.ts`).
 */
export async function webpOf(png: Uint8Array): Promise<Uint8Array | undefined> {
  if (onlyPng(png)) return undefined
  const webp = await toWebp(png)
  const [a, b] = await Promise.all([pixels(png), pixels(webp)])
  return a.info.width === b.info.width && a.data.equals(b.data) ? webp : undefined
}
