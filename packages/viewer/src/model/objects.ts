// Files the viewer derives from the store's objects and keeps next to them, keyed by their sources
// (diff summaries, thumbnails). Written once.

import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { objectPath } from '@trazo/store'

/** Writes the bytes under `key` unless already there. */
export function putFile(dir: string, bytes: Uint8Array, ext: string, key: string): void {
  const path = objectPath(dir, key, ext)
  if (existsSync(path)) return
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, bytes)
  renameSync(tmp, path)
}
