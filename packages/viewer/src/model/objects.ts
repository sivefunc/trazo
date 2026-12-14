// Files the viewer adds to the store's objects: highlight images, kept as the store keeps every
// image, and derived files keyed by their sources (diff summaries, thumbnails). Written once.

import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { objectPath } from '@trazo/store'

export { putImage } from '@trazo/store'

/** Writes the bytes under `key` unless already there. */
export function putFile(dir: string, bytes: Uint8Array, ext: string, key: string): void {
  const path = objectPath(dir, key, ext)
  if (existsSync(path)) return
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, bytes)
  renameSync(tmp, path)
}
