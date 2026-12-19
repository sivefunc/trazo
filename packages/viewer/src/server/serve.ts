// `trazo serve`: the viewer on 127.0.0.1, read-write (read-only for `trazo shot`). It serves the
// built app, the model, the store's objects and thumbnails, and takes accept and label from a
// person (spec 6.8).

import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { isBaseline, isPhone, pickLandmarks, scaleOf, toTreeUnits } from '@trazo/diff'
import { imageSize } from '@trazo/diff/masks'
import type { Config, Selector } from '@trazo/format'
import { BUSY_MS, imagePath, objectPath, openStore, runState } from '@trazo/store'
import sharp from 'sharp'
import { type Built, build, readDecisionsFrom, storeDirOf } from '../model/build.ts'
import { putFile } from '../model/objects.ts'
import { capturesOf, latestIn } from '../model/query.ts'
import type { Capture, Model } from '../model/types.ts'

export interface ServeOptions {
  config: Config
  port: number
  /** The store folder; default: the config's. */
  storeDir?: string
  log?: (line: string) => void
  /** The published look (no Accept or Label) and every write refused: `trazo shot` uses it. */
  readOnly?: boolean
}

export interface Served {
  url: string
  close(): Promise<void>
}

/**
 * The built app: `viewer/` next to the installed package's one file (packages/cli/scripts/build.ts),
 * else what `bun run build` writes in packages/viewer.
 */
export const appDir = [new URL('viewer/', import.meta.url), new URL('../../dist/', import.meta.url)]
  .map((url) => fileURLToPath(url))
  .find((dir, i, all) => existsSync(dir) || i === all.length - 1) as string

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

const HASH = /^[0-9a-f]{64}$/
export const THUMB_WIDTH = 360

/** An image's thumbnail: WebP, `THUMB_WIDTH` wide at most. */
export async function thumbnailOf(image: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp(image)
      .resize({ width: THUMB_WIDTH, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer(),
  )
}

/** A screenshot at 360 px wide as WebP, made once and kept next to the screenshot. */
export async function thumbnail(dir: string, hash: string, cache: boolean): Promise<Uint8Array> {
  const cached = objectPath(dir, hash, `w${THUMB_WIDTH}.webp`)
  if (existsSync(cached)) return readFileSync(cached)
  const bytes = await thumbnailOf(readFileSync(imagePath(dir, hash)))
  if (cache) putFile(dir, bytes, `w${THUMB_WIDTH}.webp`, hash)
  return bytes
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function send(res: ServerResponse, status: number, body: string | Uint8Array, type: string) {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'content-length': typeof body === 'string' ? Buffer.byteLength(body) : body.length,
  })
  // A HEAD answer has the headers only.
  res.end(res.req?.method === 'HEAD' ? undefined : body)
}

const json = (res: ServerResponse, status: number, value: unknown) =>
  send(res, status, JSON.stringify(value), TYPES['.json'] as string)

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!req.headers['content-type']?.startsWith('application/json'))
    throw new HttpError(415, 'Send JSON.')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > 64 * 1024) throw new HttpError(413, 'The request is too large.')
    chunks.push(chunk)
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!value || typeof value !== 'object') throw new HttpError(400, 'Send a JSON object.')
  return value as Record<string, unknown>
}

function text(b: Record<string, unknown>, key: string): string {
  const v = b[key]
  if (typeof v !== 'string' || v.trim() === '') throw new HttpError(400, `\`${key}\` is missing.`)
  return v
}

/** `target/name` → its parts; the name may hold slashes (a site's path). */
function split(screen: string): { target: string; name: string } {
  const i = screen.indexOf('/')
  if (i <= 0) throw new HttpError(400, 'Name the screen as `target/name`.')
  return { target: screen.slice(0, i), name: screen.slice(i + 1) }
}

/**
 * The screens one accept or undo covers: `parts: [{ screen, profile, image? }]` (a possible
 * split has one per new screen), or one `screen`, `profile` and `image` for a single screen.
 */
function partsOf(
  b: Record<string, unknown>,
): { screen: string; profile: string; image?: string }[] {
  const raw = Array.isArray(b.parts) ? (b.parts as unknown[]) : [b]
  if (raw.length === 0 || raw.length > 50)
    throw new HttpError(400, '`parts` lists 1 to 50 screens.')
  return raw.map((p) => {
    if (!p || typeof p !== 'object') throw new HttpError(400, 'Each part is an object.')
    const o = p as Record<string, unknown>
    const image = typeof o.image === 'string' && o.image ? o.image : undefined
    return { screen: text(o, 'screen'), profile: text(o, 'profile'), ...(image ? { image } : {}) }
  })
}

/**
 * 2 to 5 landmarks from an accepted capture's element tree, with its step's masks left out; none
 * when the tree or the step cannot be read. Only what is the screen's own (spec 6.4): nothing a
 * target's `statuses:` selector marks, only what every `ok` capture of the screen in that run
 * shows, and nothing on half or more of the target's other screens (their latest capture).
 */
function landmarksOf(
  store: ReturnType<typeof openStore>,
  model: Model,
  config: Config,
  c: Capture | undefined,
): Selector[] {
  if (!c?.tree) return []
  try {
    const treeOf = (hash: string) =>
      JSON.parse(new TextDecoder().decode(store.read(hash))) as Parameters<typeof pickLandmarks>[0]
    const tree = treeOf(c.tree)
    const row = store
      .steps(c.run)
      .find((s) => s.runFlow === c.flow && s.index === c.step && s.image === c.image)
    const scale = scaleOf(tree, imageSize(store.read(c.image))?.[0] ?? 0)
    const masks = row?.masks.length && scale ? toTreeUnits(row.masks, scale) : []
    const { target } = split(c.screen)
    const ok = (x: Capture) => x.result === 'ok' && x.status === undefined && x.tree
    const visits = capturesOf(model, c.screen, c.profile)
      .filter((x) => x.run === c.run && x !== c && ok(x))
      .map((x) => treeOf(x.tree as string))
    const others = model.screens
      .filter((s) => s.target === target && s.key !== c.screen)
      .flatMap((s) => {
        const last = capturesOf(model, s.key, c.profile).filter(ok).at(-1)
        return last ? [treeOf(last.tree as string)] : []
      })
    const statuses = Object.values(config.targets[target]?.statuses ?? {}).flat()
    return pickLandmarks(tree, {
      phone: isPhone(row?.platform ?? ''),
      masks,
      statuses,
      visits,
      others,
    })
  } catch {
    return []
  }
}

/** The capture a person accepts: the one with that image in the run, else the run's last one. */
function captureIn(model: Model, screen: string, profile: string, run: string, image: unknown) {
  const c =
    typeof image === 'string' && image
      ? capturesOf(model, screen, profile).find((x) => x.run === run && x.image === image)
      : latestIn(model, screen, profile, run)
  if (!c) throw new HttpError(404, `No such capture of ${screen} on ${profile} in run ${run}.`)
  // Spec 6.5: a capture of a step that failed is never a baseline.
  if (c.result !== 'ok') throw new HttpError(400, 'A capture of a failed step cannot be accepted.')
  if (!isBaseline(c.status))
    throw new HttpError(
      400,
      `A capture that shows \`${c.status}\` cannot be accepted: it is never a baseline.`,
    )
  return c
}

/**
 * What the store holds, cheaply: `runs` changes when a run starts, ends or is found cut off;
 * `decisions` when a label or an acceptance is written (also by `trazo label` from outside).
 */
export function storeSignature(dir: string): { runs: string; decisions: string } {
  const db = new DatabaseSync(join(dir, 'store.sqlite'), { readOnly: true, timeout: BUSY_MS })
  try {
    const cols = (db.prepare('PRAGMA table_info(runs)').all() as { name: string }[]).map(
      (c) => c.name,
    )
    const runs = db
      .prepare(
        `SELECT id, started, finished, result, ${cols.includes('pid') ? 'pid' : 'NULL'} AS pid
         FROM runs ORDER BY id`,
      )
      .all() as unknown as {
      id: string
      started: string
      finished: string | null
      result: string | null
      pid: number | null
    }[]
    const count = (table: string) =>
      JSON.stringify(db.prepare(`SELECT count(*) AS n, max(at) AS at FROM ${table}`).get())
    return {
      runs: JSON.stringify(runs.map((r) => [r.id, r.finished, runState(r)])),
      decisions: `${count('labels')}${count('accepted')}`,
    }
  } finally {
    db.close()
  }
}

export async function serve(opts: ServeOptions): Promise<Served> {
  const { config } = opts
  const dir = opts.storeDir ?? storeDirOf(config)
  const log = opts.log ?? (() => {})
  const make = () => build({ config, storeDir: dir, readOnly: opts.readOnly ?? false })
  let seen = storeSignature(dir)
  let built: Built = await make()
  let model: Model = built.model
  let modelJson = JSON.stringify(model)
  const rebuild = async () => {
    const now = storeSignature(dir)
    built = await make()
    model = built.model
    modelJson = JSON.stringify(model)
    seen = now
  }
  /** New decisions: an acceptance also changes what new captures are compared with (6.8). */
  const decide = async () => {
    model = await built.decide(readDecisionsFrom(dir))
    modelJson = JSON.stringify(model)
  }
  /**
   * Before the model is sent: runs made since the last build are built in, and
   * decisions written from outside (`trazo label`) are read again. One build at a time.
   */
  let building: Promise<void> | undefined
  const fresh = async () => {
    if (building) return building
    const now = storeSignature(dir)
    if (now.runs !== seen.runs) {
      building = rebuild().finally(() => {
        building = undefined
      })
      return building
    }
    if (now.decisions !== seen.decisions) {
      await decide()
      seen = now
    }
  }
  /**
   * Writes through the store's own functions; the store is opened only for the write. Accept
   * and label change only the decisions, so only those are applied again (a full build reads
   * every run and matches its flows; the comparisons with accepted captures are cached).
   */
  const write = async (f: (store: ReturnType<typeof openStore>) => void) => {
    const store = openStore(dir)
    try {
      f(store)
    } finally {
      store.close()
    }
    await decide()
    seen = { ...seen, decisions: storeSignature(dir).decisions }
  }

  const server = createServer(async (req, res) => {
    let path = '?'
    try {
      try {
        path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
      } catch {
        throw new HttpError(400, 'Bad URL.')
      }
      // Only this machine's own names: a page on another site that points its name at
      // 127.0.0.1 (DNS rebinding) can neither read the model nor write.
      const host = req.headers.host ?? ''
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)
        throw new HttpError(403, 'This viewer answers on 127.0.0.1 only.')
      if (req.method === 'POST') {
        if (opts.readOnly) throw new HttpError(403, 'This viewer is read-only.')
        // Only this page writes: browsers send Origin with every POST; a plain script does not.
        if (req.headers.origin !== `http://${host}`)
          throw new HttpError(403, 'Writes come from the viewer page only.')
        if (path === '/api/rebuild') {
          await rebuild()
          return json(res, 200, { ok: true })
        }
        // A write is checked against the store as it is now.
        await fresh()
        if (path === '/api/accept') {
          // Every part is checked before anything is written, then all are written in one
          // transaction: a possible split is accepted whole or not at all.
          const b = await body(req)
          const run = text(b, 'run')
          const at = new Date().toISOString()
          const note = typeof b.note === 'string' && b.note ? b.note : null
          const rowsIn: Capture[] = []
          const rows = partsOf(b).map((p) => {
            const c = captureIn(model, p.screen, p.profile, run, p.image)
            rowsIn.push(c)
            const { target, name } = split(p.screen)
            return {
              target,
              screen: name,
              profile: p.profile,
              image: c.image,
              tree: c.tree ?? null,
              acceptedBy: 'person',
              at,
              note,
              run,
            }
          })
          // The arrival check's landmarks are taken now, from the accepted capture, and kept
          // with it: a later run uses them and no agent changes them (spec 6.4).
          await write((store) =>
            store.acceptAll(
              rows.map((r, i) => ({
                ...r,
                landmarks: landmarksOf(store, model, config, rowsIn[i]),
              })),
            ),
          )
          for (const r of rows)
            log(`accepted ${r.target}/${r.screen} (${r.profile}) from run ${run}`)
          return json(res, 200, { ok: true })
        }
        if (path === '/api/unaccept') {
          const b = await body(req)
          const run = text(b, 'run')
          const parts = partsOf(b).map((p) => {
            const { target, name } = split(p.screen)
            // The exact image this change accepted when the page names it; else any of the run's.
            const images = p.image
              ? [p.image]
              : capturesOf(model, p.screen, p.profile)
                  .filter((c) => c.run === run)
                  .map((c) => c.image)
            return { target, screen: name, profile: p.profile, images }
          })
          let gone = 0
          await write((store) => {
            gone = store.unacceptAll(parts, run)
          })
          if (gone === 0) throw new HttpError(404, `Nothing from run ${run} was accepted.`)
          for (const p of parts)
            log(`undid the acceptance of ${p.target}/${p.screen} (${p.profile}) from run ${run}`)
          return json(res, 200, { ok: true })
        }
        if (path === '/api/label') {
          const b = await body(req)
          const screen = text(b, 'screen')
          const verdict = text(b, 'verdict')
          if (verdict !== 'intended' && verdict !== 'bug')
            throw new HttpError(400, '`verdict` is `intended` or `bug`.')
          const { target, name } = split(screen)
          // Only a screen, profile and runs the model has.
          const profile = text(b, 'profile')
          const from = text(b, 'from')
          const to = text(b, 'to')
          const known = model.screens.find((s) => s.key === screen)
          if (!known) throw new HttpError(404, `There is no screen ${screen}.`)
          if (!known.profiles.includes(profile))
            throw new HttpError(404, `${screen} has no captures on ${profile}.`)
          for (const id of [from, to])
            if (!model.runs.some((r) => r.id === id))
              throw new HttpError(404, `There is no run ${id}.`)
          const label = {
            target,
            screen: name,
            profile,
            runA: from,
            runB: to,
            verdict,
            reason: text(b, 'reason'),
            labeledBy: 'person',
            at: new Date().toISOString(),
          } as const
          await write((store) => store.addLabel(label))
          log(`labeled ${screen} ${verdict}`)
          return json(res, 200, { ok: true })
        }
        throw new HttpError(404, 'Not found.')
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'GET or POST.')

      if (path === '/model.json') {
        await fresh()
        return send(res, 200, modelJson, TYPES['.json'] as string)
      }
      const obj = /^\/objects\/([0-9a-f]{64})\.(webp|png|json)$/.exec(path)
      if (obj) {
        // An image is sent as the store has it, WebP or PNG, whichever the address says.
        const hash = obj[1] as string
        const file = obj[2] === 'json' ? objectPath(dir, hash, 'json') : imagePath(dir, hash)
        if (!existsSync(file)) throw new HttpError(404, 'No such object.')
        return send(res, 200, readFileSync(file), TYPES[extname(file)] as string)
      }
      const thumb = /^\/thumbs\/([0-9a-f]{64})\.webp$/.exec(path)
      if (thumb) {
        const hash = thumb[1] as string
        if (!HASH.test(hash) || !existsSync(imagePath(dir, hash)))
          throw new HttpError(404, 'No such screenshot.')
        return send(res, 200, await thumbnail(dir, hash, true), TYPES['.webp'] as string)
      }

      // The app's files.
      const rel = normalize(path === '/' ? '/index.html' : path).replace(/^[/\\]+/, '')
      const file = join(appDir, rel)
      if (!file.startsWith(appDir) || rel.split(sep).includes('..'))
        throw new HttpError(404, 'Not found.')
      if (!existsSync(file) || !statSync(file).isFile()) {
        if (rel === 'index.html')
          throw new HttpError(
            500,
            'The viewer is not built: run `bun run build` in packages/viewer.',
          )
        throw new HttpError(404, 'Not found.')
      }
      return send(res, 200, readFileSync(file), TYPES[extname(file)] ?? 'application/octet-stream')
    } catch (e) {
      const status = e instanceof HttpError ? e.status : e instanceof SyntaxError ? 400 : 500
      if (status === 500) log(`error on ${req.method} ${path}: ${(e as Error).stack ?? e}`)
      return json(res, status, { ok: false, error: (e as Error).message })
    }
  })

  let port = opts.port
  await new Promise<void>((ok, fail) => {
    server.once('error', fail)
    server.listen(opts.port, '127.0.0.1', () => ok())
  })
  const address = server.address()
  if (typeof address === 'object' && address) port = address.port
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () => new Promise<void>((ok) => server.close(() => ok())),
  }
}

/**
 * A published folder as plain files on a free port of 127.0.0.1, as a host would serve it: `trazo
 * publish` takes the link preview's picture of it, so the picture shows what the export shows.
 */
export async function serveFolder(dir: string): Promise<Served> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)
    const rel = normalize(path === '/' ? '/index.html' : path).replace(/^[/\\]+/, '')
    const file = join(dir, rel)
    if (rel.split(sep).includes('..') || !existsSync(file) || !statSync(file).isFile())
      return send(res, 404, 'Not found.', 'text/plain')
    return send(res, 200, readFileSync(file), TYPES[extname(file)] ?? 'application/octet-stream')
  })
  await new Promise<void>((ok, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => ok())
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () => new Promise<void>((ok) => server.close(() => ok())),
  }
}
