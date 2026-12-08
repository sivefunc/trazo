// Files the viewer adds to the store's objects: highlight images (by their own hash), and
// derived files keyed by their sources (diff summaries, thumbnails). Written once.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { objectPath } from '@trazo/store'

/** Writes the bytes under `key` (default: their SHA-256) unless already there; returns the key. */
export function putFile(dir: string, bytes: Uint8Array, ext: string, key?: string): string {
  const hash = key ?? createHash('sha256').update(bytes).digest('hex')
  const path = objectPath(dir, hash, ext)
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.${process.pid}.tmp`
    writeFileSync(tmp, bytes)
    renameSync(tmp, path)
  }
  return hash
}
