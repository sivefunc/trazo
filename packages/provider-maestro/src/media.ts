// The files a step uploads, as fresh copies: the photo library dates a photo by its file, and the
// system picker takes the newest photo, so what `upload` adds must be newer than every photo.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { type Action, missingUpload, type ResolvedStep, uploadPath } from '@trazo/format'

type Upload = Extract<Action, { upload: unknown }>['upload']

/**
 * Writes a fresh copy for each upload in the step into `<runDir>/media/` and returns where they
 * went, by the step's `file`, in the order of the uploads: two uploads of the same file get two
 * copies, so each one adds a new photo. Files are relative to `configDir`, or outside it (`uploadPath`);
 * one that is not there fails with what makes it. `seq` keeps names unique.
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
    const from = uploadPath(configDir, a.upload.file)
    const bytes = await readFile(from).catch((e: unknown) => {
      if ((e as { code?: string }).code === 'ENOENT')
        throw new Error(missingUpload(a.upload.file, from))
      throw e
    })
    const unique = `${Date.now()}-${seq()}`
    const real = basename(from)
    const dir = join(runDir, 'media')
    const to = (await keep?.(a.upload, real, from))
      ? join(dir, unique, real)
      : join(dir, `${unique}${extname(from)}`)
    await mkdir(dirname(to), { recursive: true })
    // Written, not copied: a copy can keep the file's dates.
    await writeFile(to, bytes)
    copies.set(a.upload.file, [...(copies.get(a.upload.file) ?? []), to])
  }
  return copies
}
