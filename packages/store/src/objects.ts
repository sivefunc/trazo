// Content-addressed files: `objects/ab/<rest of the sha256>.<ext>`, written once.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export function objectPath(dir: string, hash: string, ext: string): string {
  return join(dir, 'objects', hash.slice(0, 2), `${hash.slice(2)}.${ext}`)
}

/** Writes a file whole: a temp file, then a rename, so a cut run never leaves half of it. */
export function writeObject(path: string, bytes: Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, bytes)
  renameSync(tmp, path)
}

/** Writes the bytes unless the same bytes are already there; returns their SHA-256. */
export function putObject(dir: string, bytes: Uint8Array, ext: string): string {
  const hash = createHash('sha256').update(bytes).digest('hex')
  const path = objectPath(dir, hash, ext)
  if (!existsSync(path)) writeObject(path, bytes)
  return hash
}
