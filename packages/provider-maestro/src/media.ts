// The files a step uploads, as fresh copies: the photo library dates a photo by its file, and the
// system picker takes the newest photo, so what `upload` adds must be newer than every photo.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve as resolvePath } from 'node:path'
import type { Action, ResolvedStep } from '@trazo/format'

type Upload = Extract<Action, { upload: unknown }>['upload']

/**
 * Writes a fresh copy for each upload in the step into `<runDir>/media/` and returns where they
 * went, by the step's `file`, in the order of the uploads: two uploads of the same file get two
 * copies, so each one adds a new photo. Files are relative to `configDir`. `seq` keeps names unique.
 * A copy is named `<ms>-<n><ext>`, unless `keep` says the upload may keep the file's own name
 * (`real`; `from` is the file it copies): then it is `<ms>-<n>/<real>`, its own folder, so `seq`
 * still keeps the paths apart.
 */
export async function freshCopies(
  step: ResolvedStep,
  configDir: string,
  runDir: string,
  seq: () => number,
  keep?: (upload: Upload, real: string, from: string) => Promise<boolean>,
): Promise<Map<string, string[]>> {
  const copies = new Map<string, string[]>()
  for (const a of step.do ?? []) {
    if (typeof a !== 'object' || !('upload' in a)) continue
    const from = resolvePath(configDir, a.upload.file)
    const unique = `${Date.now()}-${seq()}`
    const real = basename(from)
    const dir = join(runDir, 'media')
    const to = (await keep?.(a.upload, real, from))
      ? join(dir, unique, real)
      : join(dir, `${unique}${extname(from)}`)
    await mkdir(dirname(to), { recursive: true })
    // Written, not copied: a copy can keep the file's dates.
    await writeFile(to, await readFile(from))
    copies.set(a.upload.file, [...(copies.get(a.upload.file) ?? []), to])
  }
  return copies
}
