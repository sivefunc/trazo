// One Node process serves the JSON API (/api), the back office (/backoffice) and the partner site
// (/partner). Port from PORT, default 4010. It listens on 127.0.0.1 only: its test hooks (reset,
// seed, clock, version) must not be open to the network. The Android emulator still reaches it, as
// http://10.0.2.2:4010, which is the host's loopback. API_HOST=0.0.0.0 listens on every interface
// (a real phone on the same network, say).

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { backoffice } from '../../backoffice/routes.ts'
import { partner } from '../../partner/routes.ts'
import { lastPush, testHook } from './hooks.ts'
import { esc, page, type Reply, type SiteRequest } from './html.ts'
import { answer, chooseOffice, createRequest, label, MoveError, rate } from './statuses.ts'
import {
  type ApiReply,
  addPerson,
  type Category,
  officeName,
  type Request,
  now,
  store,
} from './store.ts'

const categories: Category[] = ['repair', 'paperwork', 'health', 'other']
const MIN_DETAILS = 20

/** The JSON API, without HTTP: what `/api/...` answers. Exported for the tests. */
export function api(
  method: string,
  path: string,
  query: URLSearchParams,
  body: Record<string, unknown>,
): ApiReply {
  // The runner's ready check; it answers while the network is "down" too.
  if (method === 'GET' && path === '/api/health') return { status: 200, json: { ok: true } }
  // The app reads it once at start, so it answers while the network is "down" too. Each read is
  // logged (in memory and on stdout, which `trazo run` keeps as server-api.log in the run folder).
  if (method === 'GET' && path === '/api/version') {
    const read = {
      n: store.versionReads.length + 1,
      version: store.version,
      client: query.get('client') ?? 'unknown',
    }
    store.versionReads.push(read)
    console.log(`version read ${JSON.stringify(read)}`)
    return { status: 200, json: { version: store.version } }
  }
  if (method === 'GET' && path === '/api/test/version-reads')
    return { status: 200, json: { reads: store.versionReads } }
  if (method === 'GET' && path === '/api/test/notification') return lastPush(query)
  if (path.startsWith('/api/test/')) {
    return method === 'POST' ? testHook(path, body) : { status: 405 }
  }
  if (store.networkDown) return { status: 503, json: { error: 'network down (test hook)' } }

  if (method === 'POST' && path === '/api/people') {
    const name = text(body.name)
    const pin = text(body.pin)
    if (!name || !pin) return { status: 400, json: { error: 'name and pin are required' } }
    const person = addPerson({
      forWhom: body.forWhom === 'other' ? 'other' : 'me',
      name,
      ...(body.forWhom === 'other' && body.otherName ? { otherName: text(body.otherName) } : {}),
      idNumber: text(body.idNumber),
      ...(body.idPhoto ? { idPhoto: text(body.idPhoto) } : {}),
      phone: text(body.phone),
      email: text(body.email),
      pin,
      ...(body.survey ? { survey: body.survey } : {}),
    })
    return { status: 200, json: { id: person.id, name: person.name } }
  }

  if (method === 'POST' && path === '/api/login') {
    const person = [...store.people.values()].find(
      (p) => p.name === text(body.name).trim() && p.pin === text(body.pin),
    )
    if (!person) return { status: 401, json: { error: 'wrong name or PIN' } }
    return { status: 200, json: { id: person.id, name: person.name } }
  }

  if (method === 'POST' && path === '/api/requests') {
    const personId = Number(body.personId)
    const category = body.category as Category
    const photos = Array.isArray(body.photos) ? body.photos.map(String) : []
    if (!store.people.has(personId) || !categories.includes(category) || photos.length > 3) {
      return { status: 400, json: { error: 'personId, category or photos is wrong' } }
    }
    // The same rule as the app's details screen.
    if (typeof body.details !== 'string' || body.details.trim().length < MIN_DETAILS) {
      return { status: 400, json: { error: `details needs at least ${MIN_DETAILS} characters` } }
    }
    const request = createRequest(personId, category, body.details, photos)
    return { status: 200, json: { id: request.id, status: request.status } }
  }

  if (method === 'GET' && path === '/api/requests') {
    const personId = Number(query.get('personId'))
    const list = [...store.requests.values()]
      .filter((r) => r.personId === personId)
      .map((r) => ({
        id: r.id,
        category: r.category,
        status: r.status,
        label: label(r.status),
        updatedAt: r.updatedAt,
      }))
    return { status: 200, json: list }
  }

  const match = path.match(/^\/api\/requests\/(\d+)(\/[a-z]+)?$/)
  const request = match ? store.requests.get(Number(match[1])) : undefined
  if (!request) return { status: 404, json: { error: 'not found' } }
  const action = `${method} ${match?.[2] ?? ''}`

  if (action === 'GET ') return { status: 200, json: details(request) }
  if (action === 'GET /messages') return { status: 200, json: request.messages }
  if (action === 'POST /messages') {
    const message = text(body.text).trim()
    if (!message) return { status: 400, json: { error: 'text is required' } }
    request.messages.push({ from: 'person', text: message, at: now() })
    return { status: 204 }
  }
  if (action === 'POST /answers') {
    // One answer per question, each text (an answer may be empty, as the app allows).
    const answers = body.answers
    const asked = request.questions?.length ?? 0
    if (
      !Array.isArray(answers) ||
      !answers.every((a) => typeof a === 'string') ||
      answers.length !== asked
    ) {
      return {
        status: 400,
        json: { error: `answers needs one text for each of ${asked} questions` },
      }
    }
    answer(request, answers)
    return { status: 204 }
  }
  if (action === 'POST /office') {
    chooseOffice(request, text(body.officeId))
    return { status: 204 }
  }
  if (action === 'POST /rating') {
    rate(request, Number(body.stars))
    return { status: 204 }
  }
  return { status: 404, json: { error: 'not found' } }
}

/** `GET /api/requests/:id`: what the app shows of a request. */
function details(r: Request) {
  return {
    id: r.id,
    category: r.category,
    details: r.details,
    status: r.status,
    label: label(r.status),
    ...(r.result ? { result: r.result } : {}),
    ...(r.reason ? { reason: r.reason } : {}),
    ...(r.reasonCategory ? { reasonCategory: r.reasonCategory } : {}),
    photos: r.photos.length,
    ...(r.questions ? { questions: r.questions } : {}),
    ...(r.offers ? { offices: r.offers } : {}),
    ...(r.officeId ? { office: { id: r.officeId, name: officeName(r.officeId) } } : {}),
    ...(r.appointmentAt ? { appointmentAt: r.appointmentAt } : {}),
    timeline: r.timeline,
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {}
  for (const part of (header ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=')
    if (!name) continue
    try {
      cookies[name] = decodeURIComponent(value.join('='))
    } catch {
      // A malformed cookie (another local service may set one on 127.0.0.1) is skipped.
    }
  }
  return cookies
}

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
}

function sendApi(res: ServerResponse, reply: ApiReply): void {
  if (reply.json === undefined) {
    res.writeHead(reply.status, cors).end()
    return
  }
  res
    .writeHead(reply.status, { ...cors, 'content-type': 'application/json' })
    .end(JSON.stringify(reply.json))
}

function sendSite(res: ServerResponse, reply: Reply): void {
  const headers: Record<string, string> = {}
  if (reply.location) headers.location = reply.location
  if (reply.cookie) headers['set-cookie'] = reply.cookie
  if (reply.html !== undefined) headers['content-type'] = 'text/html; charset=utf-8'
  res.writeHead(reply.status, headers).end(reply.html)
}

const sites: { prefix: string; handle: (request: SiteRequest) => Reply }[] = [
  { prefix: '/backoffice', handle: backoffice },
  { prefix: '/partner', handle: partner },
]

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const method = req.method ?? 'GET'
  const raw = await readBody(req)

  if (url.pathname.startsWith('/api/')) {
    if (method === 'OPTIONS') return sendApi(res, { status: 204 })
    let body: Record<string, unknown> = {}
    try {
      const parsed: unknown = raw ? JSON.parse(raw) : {}
      // Only a JSON object is a body; `null`, a number or a list is treated as no body.
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
        body = parsed as Record<string, unknown>
    } catch {
      return sendApi(res, { status: 400, json: { error: 'body is not JSON' } })
    }
    try {
      return sendApi(res, api(method, url.pathname, url.searchParams, body))
    } catch (error) {
      if (error instanceof MoveError)
        return sendApi(res, { status: 409, json: { error: error.message } })
      // Never let one bad request stop the server that every flow runs against.
      console.error(error)
      return sendApi(res, { status: 500, json: { error: 'server error' } })
    }
  }

  for (const site of sites) {
    if (url.pathname === site.prefix || url.pathname.startsWith(`${site.prefix}/`)) {
      try {
        const reply = site.handle({
          method,
          path: url.pathname.slice(site.prefix.length) || '/',
          query: url.searchParams,
          form: new URLSearchParams(raw),
          cookies: parseCookies(req.headers.cookie),
        })
        return sendSite(res, reply)
      } catch (error) {
        if (error instanceof MoveError) {
          return sendSite(res, {
            status: 409,
            html: page('Not allowed', `<p>${esc(error.message)}</p>`),
          })
        }
        console.error(error)
        return sendSite(res, { status: 500, html: page('Server error', '<p>Server error</p>') })
      }
    }
  }

  if (url.pathname === '/') return sendSite(res, { status: 303, location: '/backoffice' })
  sendSite(res, { status: 404, html: 'Not found' })
})

// Only when run as the server, not when a test imports `api`.
if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4010)
  const host = process.env.API_HOST ?? '127.0.0.1'
  server.listen(port, host, () => {
    console.log(`Sample API and sites on http://${host}:${port}`)
  })
}
