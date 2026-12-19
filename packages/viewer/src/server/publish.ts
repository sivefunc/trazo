// `trazo publish --out <dir>`: the viewer as a static folder, read-only (spec 6.9, 6.10). It
// holds the built app, `model.json`, a thumbnail of every screenshot the model names, and the
// full screenshots and highlight images the screen page shows. Nothing else leaves the store:
// no element trees, no logs, no database. Where the folder is hosted is not Trazo's business.
// With `redact:` rules in the config, the screens they name are published painted over
// (redact.ts): their original screenshots are never written to the folder.

import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { extname, join, resolve } from 'node:path'
import type { Config } from '@trazo/format'
import { imagePath } from '@trazo/store'
import { buildModel, storeDirOf } from '../model/build.ts'
import type { Model } from '../model/types.ts'
import { redact } from './redact.ts'
import { appDir, thumbnail, thumbnailOf } from './serve.ts'

export interface PublishOptions {
  config: Config
  /** The folder to write; it must be empty, missing, or an earlier export (which is replaced). */
  out: string
  /** The store folder; default: the config's. */
  storeDir?: string
  /** The first run to export (a run id or an ISO date-time); default: the config's `publishSince`. */
  since?: string
  log?: (line: string) => void
}

export interface Published {
  out: string
  thumbs: number
  images: number
  bytes: number
  /** Screenshots painted over by the config's `redact:` rules; absent without rules that apply. */
  redacted?: number
  /** Where the export starts (`publishSince` or `--since`); absent when it has every run. */
  since?: { at: string; run?: string }
}

/** The link preview's picture (`publishUrl`), written next to `index.html` by the command line. */
export const PREVIEW = 'preview.jpg'

const attr = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c,
  )

/**
 * The tags a chat app or a social site reads to preview a link to the export: its title and a line
 * on what it holds, and with `url` (the config's `publishUrl`) the address and the picture, which
 * must be absolute.
 */
export function previewTags(model: Model, url?: string): string {
  const named = model.targets.filter((t) => t.kind !== 'backend').map((t) => t.title)
  const title = `Trazo${named.length ? `: ${named.join(', ')}` : ''}`
  const last = model.runs.at(-1)?.started.slice(0, 10)
  const description = `${model.screens.length} screens in ${model.flows.length} flows${last ? `, last run on ${last}` : ''}. Read-only.`
  const tags: [string, string, string][] = [
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', 'Trazo'],
    ['property', 'og:title', title],
    ['property', 'og:description', description],
    ['name', 'description', description],
  ]
  if (url) {
    const base = url.endsWith('/') ? url : `${url}/`
    tags.push(
      ['property', 'og:url', base],
      ['property', 'og:image', new URL(PREVIEW, base).href],
      ['property', 'og:image:width', '1200'],
      ['property', 'og:image:height', '630'],
      ['name', 'twitter:card', 'summary_large_image'],
    )
  } else tags.push(['name', 'twitter:card', 'summary'])
  return tags.map(([k, n, v]) => `<meta ${k}="${n}" content="${attr(v)}" />`).join('\n    ')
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
  const since = opts.since ?? config.publishSince
  const built = await buildModel({
    config,
    storeDir: dir,
    readOnly: true,
    ...(since !== undefined ? { since } : {}),
  })
  if (built.since) log(`Runs from ${built.since.run ?? built.since.at} on.`)
  const hidden = config.redact?.length
    ? await redact(built, { dir, rules: config.redact, log })
    : undefined
  const model = hidden?.model ?? built
  // A redacted image: its painted bytes, which only this export has.
  const own = hidden?.images ?? new Map()
  // A rule covers it and it could not be painted: its original is never copied, also if it shows up meanwhile.
  const withheld = hidden?.withheld ?? new Set<string>()
  if (hidden) log(`Redacted ${hidden.painted} screenshots.`)
  prepare(out)
  cpSync(appDir, out, { recursive: true })
  writeFileSync(join(out, MARK), 'Written by `trazo publish`; the next export replaces it.\n')
  const index = join(out, 'index.html')
  writeFileSync(
    index,
    readFileSync(index, 'utf8').replace(
      '</title>',
      `</title>\n    ${previewTags(model, config.publishUrl)}`,
    ),
  )
  let bytes = 0

  const { thumbs, full } = imagesOf(model)
  mkdirSync(join(out, 'objects'), { recursive: true })
  mkdirSync(join(out, 'thumbs'), { recursive: true })
  let images = 0
  const png: string[] = []
  for (const hash of full) {
    const mine = own.get(hash)
    if (mine) {
      if (mine.ext === 'png') png.push(hash)
      writeFileSync(join(out, 'objects', `${hash}.${mine.ext}`), mine.bytes)
      bytes += mine.bytes.length
      images++
      continue
    }
    if (withheld.has(hash)) {
      log(`missing screenshot ${hash}; skipped`)
      continue
    }
    const src = imagePath(dir, hash)
    if (!existsSync(src)) {
      log(`missing screenshot ${hash}; skipped`)
      continue
    }
    // Copied as the store has it; the model names the PNGs, so the page knows their address.
    const ext = extname(src)
    if (ext === '.png') png.push(hash)
    copyFileSync(src, join(out, 'objects', `${hash}${ext}`))
    bytes += statSync(src).size
    images++
  }
  const modelJson = JSON.stringify(png.length > 0 ? { ...model, png } : model)
  writeFileSync(join(out, 'model.json'), modelJson)
  bytes += Buffer.byteLength(modelJson)
  log(`Making ${thumbs.size} thumbnails…`)
  let made = 0
  await pool([...thumbs], 4, async (hash) => {
    const mine = own.get(hash)
    if (!mine && (withheld.has(hash) || !existsSync(imagePath(dir, hash)))) return
    // A redacted image's thumbnail is made from it, and not kept in the store.
    const webp = mine ? await thumbnailOf(mine.bytes) : await thumbnail(dir, hash, true)
    writeFileSync(join(out, 'thumbs', `${hash}.webp`), webp)
    bytes += webp.length
    made++
  })
  return {
    out,
    thumbs: made,
    images,
    bytes,
    ...(hidden ? { redacted: hidden.painted } : {}),
    ...(model.since ? { since: model.since } : {}),
  }
}
