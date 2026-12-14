// `trazo publish --out <dir>`: the viewer as a static folder, read-only (spec 6.9, 6.10). It
// holds the built app, `model.json`, a thumbnail of every screenshot the model names, and the
// full screenshots and highlight images the screen page shows. Nothing else leaves the store:
// no element trees, no logs, no database. Where the folder is hosted is not Trazo's business.

import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import type { Config } from '@trazo/format'
import { imagePath, toWebp } from '@trazo/store'
import { buildModel, storeDirOf } from '../model/build.ts'
import type { Model } from '../model/types.ts'
import { appDir, thumbnail } from './serve.ts'

export interface PublishOptions {
  config: Config
  /** The folder to write; it must be empty, missing, or an earlier export (which is replaced). */
  out: string
  /** The store folder; default: the config's. */
  storeDir?: string
  log?: (line: string) => void
}

export interface Published {
  out: string
  thumbs: number
  images: number
  bytes: number
}

/** Marks a folder as written by `publish`, so the next export may replace it. */
const MARK = '.trazo-export'

/** The screenshots the model names: every one gets a thumbnail; `full` ones also the whole image. */
export function imagesOf(model: Model): { thumbs: Set<string>; full: Set<string> } {
  const full = new Set<string>()
  for (const c of model.captures) full.add(c.image)
  for (const c of model.changes) {
    if (c.before) full.add(c.before)
    if (c.after) full.add(c.after)
  }
  const thumbs = new Set(full)
  for (const v of model.visits) for (const it of v.items) if (it.image) thumbs.add(it.image)
  // Highlight images are shown full size on the screen page and as thumbnails in the review list.
  for (const c of model.changes)
    if (c.highlight) {
      full.add(c.highlight)
      thumbs.add(c.highlight)
    }
  return { thumbs, full }
}

/**
 * Throws unless `out` can take an export: missing, empty, or an earlier export. Checked before
 * the model is built, so a wrong folder fails at once.
 */
export function checkOut(out: string): void {
  if (!existsSync(out)) return
  if (!statSync(out).isDirectory()) throw new Error(`${out} is a file, not a folder.`)
  const entries = readdirSync(out)
  if (entries.length > 0 && !entries.includes(MARK))
    throw new Error(
      `${out} is not empty and is not an earlier export: pick an empty or new folder.`,
    )
}

/** Empties an earlier export (checked by `checkOut`), or makes the folder. */
function prepare(out: string) {
  checkOut(out)
  if (!existsSync(out)) return mkdirSync(out, { recursive: true })
  for (const e of readdirSync(out)) rmSync(join(out, e), { recursive: true, force: true })
}

async function pool<T>(items: T[], n: number, f: (t: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < items.length) await f(items[next++] as T)
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker))
}

export async function publish(opts: PublishOptions): Promise<Published> {
  const { config } = opts
  const dir = opts.storeDir ?? storeDirOf(config)
  const log = opts.log ?? (() => {})
  const out = resolve(opts.out)
  const store = resolve(dir)
  if (out === store || out.startsWith(`${store}/`))
    throw new Error('Write the export outside the store.')
  // Replacing an earlier export empties the folder: a store inside it would go too.
  if (store.startsWith(`${out}/`))
    throw new Error(`The store is inside ${out}; write the export to another folder.`)
  checkOut(out)
  if (!existsSync(join(appDir, 'index.html')))
    throw new Error('The viewer is not built: run `bun run --cwd packages/viewer build`.')

  log('Building the model…')
  const model = await buildModel({ config, storeDir: dir, readOnly: true })
  prepare(out)
  cpSync(appDir, out, { recursive: true })
  const modelJson = JSON.stringify(model)
  writeFileSync(join(out, 'model.json'), modelJson)
  writeFileSync(join(out, MARK), 'Written by `trazo publish`; the next export replaces it.\n')
  let bytes = Buffer.byteLength(modelJson)

  const { thumbs, full } = imagesOf(model)
  mkdirSync(join(out, 'objects'), { recursive: true })
  mkdirSync(join(out, 'thumbs'), { recursive: true })
  let images = 0
  await pool([...full], 4, async (hash) => {
    const src = imagePath(dir, hash)
    if (!existsSync(src)) return log(`missing screenshot ${hash}; skipped`)
    // The export has one format, so the page knows every address: a PNG from before is converted.
    const webp = src.endsWith('.png') ? await toWebp(readFileSync(src)) : readFileSync(src)
    writeFileSync(join(out, 'objects', `${hash}.webp`), webp)
    bytes += webp.length
    images++
  })
  log(`Making ${thumbs.size} thumbnails…`)
  let made = 0
  await pool([...thumbs], 4, async (hash) => {
    if (!existsSync(imagePath(dir, hash))) return
    const webp = await thumbnail(dir, hash, true)
    writeFileSync(join(out, 'thumbs', `${hash}.webp`), webp)
    bytes += webp.length
    made++
  })
  return { out, thumbs: made, images, bytes }
}
