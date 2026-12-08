// The files a step uploads, as fresh copies: the photo library dates a photo by its file, and the
// system picker takes the newest photo, so what `upload` adds must be newer than every photo.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { extname, join, resolve as resolvePath } from 'node:path'
import type { ResolvedStep } from '@trazo/format'

/**
 * Writes a fresh copy of each file the step uploads into `<runDir>/media/` and returns where each
 * one went, by the step's `file`. Files are relative to `configDir`. `seq` keeps names unique.
 */
export async function freshCopies(
  step: ResolvedStep,
  configDir: string,
  runDir: string,
  seq: () => number,
): Promise<Map<string, string>> {
  const copies = new Map<string, string>()
  for (const a of step.do ?? []) {
    if (typeof a !== 'object' || !('upload' in a)) continue
    const from = resolvePath(configDir, a.upload.file)
    const dir = join(runDir, 'media')
    await mkdir(dir, { recursive: true })
    const to = join(dir, `${Date.now()}-${seq()}${extname(from)}`)
    // Written, not copied: a copy can keep the file's dates.
    await writeFile(to, await readFile(from))
    copies.set(a.upload.file, to)
  }
  return copies
}
