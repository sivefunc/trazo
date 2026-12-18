// Trazo's end of the link to the helper inside the app (`@trazo/agent-react-native`, speed spec 4):
// a small HTTP server on this computer that the app polls. The app says hello on every start of its
// code (a launch, a reload), asks for the next command (held until there is one) and posts results.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AgentCommand, AgentHello, AgentResult } from '@trazo/agent-react-native/protocol'

/** How long the app's ask for a command is held before an empty answer; it asks again at once. */
export const POLL_HOLD_MS = 20_000

/** A command the helper could not do; `native`: the device can (Trazo then uses Maestro). */
export class AgentFailure extends Error {
  native: boolean
  /** The helper failed before it pressed or typed anything: the app is as it was, so the device may try. */
  unreached: boolean
  constructor(message: string, native = false, unreached = false) {
    super(message)
    this.native = native
    this.unreached = unreached
  }
}

interface Waiting {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timer: NodeJS.Timeout
}

export class AgentServer {
  private server: Server
  private hello: AgentHello | undefined
  /** Starts of the app a later one replaced: they never come back (their code is gone), so one that does is
   * another copy of the app (left running by an earlier run) and must not take the link back. */
  private replaced = new Set<string>()
  private helloWaiters: ((h: AgentHello) => void)[] = []
  private queue: (AgentCommand & { id: number })[] = []
  private poll: ServerResponse | undefined
  private pollTimer: NodeJS.Timeout | undefined
  private waiting = new Map<number, Waiting>()
  /** Commands handed to the app's code, not yet answered. */
  private sent = new Set<number>()
  private next = 0
  readonly port: number

  private constructor(server: Server, port: number) {
    this.server = server
    this.port = port
  }

  /** Listens on 127.0.0.1 only: the simulator reaches it as is, an emulator through `adb reverse`. */
  static open(port: number): Promise<AgentServer> {
    return new Promise((resolve, reject) => {
      let agent: AgentServer | undefined
      const server = createServer((req, res) => {
        agent?.handle(req, res).catch(() => {
          res.statusCode = 500
          res.end()
        })
      })
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        const address = server.address()
        agent = new AgentServer(
          server,
          typeof address === 'object' && address ? address.port : port,
        )
        resolve(agent)
      })
    })
  }

  /** The app's current start, if it said hello. */
  get boot(): string | undefined {
    return this.hello?.boot
  }

  get window(): AgentHello['window'] | undefined {
    return this.hello?.window
  }

  /** Waits for a hello from a start other than `not` (the app's code started again), up to `ms`. */
  helloAfter(not: string | undefined, ms: number): Promise<AgentHello | undefined> {
    if (this.hello && this.hello.boot !== not) return Promise.resolve(this.hello)
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.helloWaiters = this.helloWaiters.filter((w) => w !== done)
        resolve(undefined)
      }, ms)
      const done = (h: AgentHello) => {
        if (h.boot === not) return
        clearTimeout(timer)
        this.helloWaiters = this.helloWaiters.filter((w) => w !== done)
        resolve(h)
      }
      this.helloWaiters.push(done)
    })
  }

  /** Sends a command and waits for its result, up to `ms` beyond what the command itself may take. */
  send(command: AgentCommand, ms: number): Promise<unknown> {
    const id = ++this.next
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        this.sent.delete(id)
        this.queue = this.queue.filter((c) => c.id !== id)
        reject(
          new AgentFailure(
            `The app's helper did not answer \`${command.cmd}\` within ${ms / 1000} s.`,
          ),
        )
      }, ms)
      this.waiting.set(id, { resolve, reject, timer })
      this.queue.push({ ...command, id })
      this.flush()
    })
  }

  /** Stops at once: what the helper is still sending is cut, so restoring the device does not wait on it. */
  close(): Promise<void> {
    for (const [, w] of this.waiting) {
      clearTimeout(w.timer)
      w.reject(new AgentFailure('The session ended.'))
    }
    this.waiting.clear()
    this.answerPoll(204)
    return new Promise((r) => {
      this.server.close(() => r())
      this.server.closeAllConnections()
    })
  }

  private flush(): void {
    const c = this.queue.shift()
    if (!c) return
    if (!this.poll) {
      this.queue.unshift(c)
      return
    }
    this.sent.add(c.id)
    this.answerPoll(200, c)
  }

  private answerPoll(status: number, body?: unknown): void {
    const res = this.poll
    this.poll = undefined
    if (this.pollTimer) clearTimeout(this.pollTimer)
    this.pollTimer = undefined
    if (!res || res.writableEnded) return
    res.statusCode = status
    if (body === undefined) res.end()
    else {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(body))
    }
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const boot = url.searchParams.get('boot') ?? undefined
    if (req.method === 'POST' && url.pathname === '/agent/hello') {
      const hello = JSON.parse(await body(req)) as AgentHello
      if (this.replaced.has(hello.boot)) {
        res.statusCode = 410
        res.end()
        return
      }
      if (this.hello && this.hello.boot !== hello.boot) {
        this.replaced.add(this.hello.boot)
        // The app's code started again: what the old start was handed will never be answered. What it was
        // not handed yet stays queued for the new start.
        for (const id of this.sent) {
          const w = this.waiting.get(id)
          if (!w) continue
          clearTimeout(w.timer)
          w.reject(new AgentFailure("The app's code started again before it answered."))
          this.waiting.delete(id)
        }
        this.sent.clear()
        this.answerPoll(410) // the old start's ask: it is replaced
      }
      this.hello = hello
      for (const w of [...this.helloWaiters]) w(hello)
      res.end()
      return
    }
    if (req.method === 'GET' && url.pathname === '/agent/next') {
      // 409: no hello from this start (yet); 410: a later start replaced it.
      if (!this.hello || boot !== this.hello.boot) {
        res.statusCode = boot !== undefined && this.replaced.has(boot) ? 410 : 409
        res.end()
        return
      }
      this.answerPoll(204) // one ask at a time: the newest
      this.poll = res
      this.pollTimer = setTimeout(() => this.answerPoll(204), POLL_HOLD_MS)
      req.on('close', () => {
        if (this.poll === res) this.poll = undefined
      })
      this.flush()
      return
    }
    if (req.method === 'POST' && url.pathname === '/agent/result') {
      const result = JSON.parse(await body(req)) as AgentResult
      res.end()
      if (!this.hello || boot !== this.hello.boot) return
      // Only a command this start was handed: a result kept from another server's command has an id of its own.
      const w = this.sent.has(result.id) ? this.waiting.get(result.id) : undefined
      if (!w) return
      this.waiting.delete(result.id)
      this.sent.delete(result.id)
      clearTimeout(w.timer)
      if (result.ok) w.resolve(result.value)
      else
        w.reject(new AgentFailure(result.error, result.native === true, result.unreached === true))
      return
    }
    res.statusCode = 404
    res.end()
  }
}

function body(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []
    req.on('data', (b: Buffer) => parts.push(b))
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')))
    req.on('error', reject)
  })
}
