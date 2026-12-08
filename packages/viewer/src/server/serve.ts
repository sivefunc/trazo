// `trazo serve`: the viewer on 127.0.0.1, read-write. It serves the built app, the model, the
// store's objects and thumbnails, and takes accept and label from a person (spec 6.8).

import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Config } from '@trazo/format'
import { objectPath, openStore } from '@trazo/store'
import sharp from 'sharp'
import { buildModel, readDecisionsFrom, storeDirOf } from '../model/build.ts'
import { putFile } from '../model/objects.ts'
import { capturesOf, latestIn } from '../model/query.ts'
import type { Model } from '../model/types.ts'

export interface ServeOptions {
  config: Config
  port: number
  /** The store folder; default: the config's. */
  storeDir?: string
  log?: (line: string) => void
}

export interface Served {
  url: string
  close(): Promise<void>
}

/** The built app; `bun run build` in packages/viewer writes it. */
export const appDir = fileURLToPath(new URL('../../dist/', import.meta.url))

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

/** A screenshot at 360 px wide as WebP, made once and kept next to the screenshot. */
export async function thumbnail(dir: string, hash: string, cache: boolean): Promise<Uint8Array> {
  const cached = objectPath(dir, hash, `w${THUMB_WIDTH}.webp`)
  if (existsSync(cached)) return readFileSync(cached)
  const bytes = new Uint8Array(
    await sharp(readFileSync(objectPath(dir, hash, 'png')))
      .resize({ width: THUMB_WIDTH, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer(),
  )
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
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' })
  res.end(body)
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

/** The capture a person accepts: the one with that image in the run, else the run's last one. */
function captureIn(model: Model, screen: string, profile: string, run: string, image: unknown) {
  const c =
    typeof image === 'string' && image
      ? capturesOf(model, screen, profile).find((x) => x.run === run && x.image === image)
      : latestIn(model, screen, profile, run)
  if (!c) throw new HttpError(404, `No such capture of ${screen} on ${profile} in run ${run}.`)
  // Spec 6.5: a capture of a step that failed is never a baseline.
  if (c.result !== 'ok') throw new HttpError(400, 'A capture of a failed step cannot be accepted.')
  return c
}

export async function serve(opts: ServeOptions): Promise<Served> {
  const { config } = opts
  const dir = opts.storeDir ?? storeDirOf(config)
  const log = opts.log ?? (() => {})
  const build = () => buildModel({ config, storeDir: dir, readOnly: false })
  let model: Model = await build()
  let modelJson = JSON.stringify(model)
  const rebuild = async () => {
    model = await build()
    modelJson = JSON.stringify(model)
  }
  /**
   * Writes through the store's own functions; the store is opened only for the write. Accept
   * and label change only the decisions, so only those are read again (a full build redoes the
   * flow diffs and takes seconds).
   */
  const write = async (f: (store: ReturnType<typeof openStore>) => void) => {
    const store = openStore(dir)
    try {
      f(store)
    } finally {
      store.close()
    }
    model = { ...model, ...readDecisionsFrom(dir) }
    modelJson = JSON.stringify(model)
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
        // Only this page writes: browsers send Origin with every POST; a plain script does not.
        if (req.headers.origin !== `http://${host}`)
          throw new HttpError(403, 'Writes come from the viewer page only.')
        if (path === '/api/rebuild') {
          await rebuild()
          return json(res, 200, { ok: true })
        }
        if (path === '/api/accept') {
          // Every part is checked before anything is written, then all are written in one
          // transaction: a possible split is accepted whole or not at all.
          const b = await body(req)
          const run = text(b, 'run')
          const at = new Date().toISOString()
          const note = typeof b.note === 'string' && b.note ? b.note : null
          const rows = partsOf(b).map((p) => {
            const c = captureIn(model, p.screen, p.profile, run, p.image)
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
            }
          })
          await write((store) => store.acceptAll(rows))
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
            gone = store.unacceptAll(parts)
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
          const label = {
            target,
            screen: name,
            profile: text(b, 'profile'),
            runA: text(b, 'from'),
            runB: text(b, 'to'),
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

      if (path === '/model.json') return send(res, 200, modelJson, TYPES['.json'] as string)
      const obj = /^\/objects\/([0-9a-f]{64})\.(png|json)$/.exec(path)
      if (obj) {
        const file = objectPath(dir, obj[1] as string, obj[2] as string)
        if (!existsSync(file)) throw new HttpError(404, 'No such object.')
        return send(res, 200, readFileSync(file), TYPES[`.${obj[2]}`] as string)
      }
      const thumb = /^\/thumbs\/([0-9a-f]{64})\.webp$/.exec(path)
      if (thumb) {
        const hash = thumb[1] as string
        if (!HASH.test(hash) || !existsSync(objectPath(dir, hash, 'png')))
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
