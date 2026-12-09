// The servers a run needs (`servers:` in the config). Each is started only when its `ready` URL
// does not answer, and only the ones started here are stopped at the end, also on failure and on
// Ctrl-C or SIGTERM (the whole process group, since commands are shell lines). A `ready` object
// also names the answer it expects; something else answering there stops the run.

import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { openSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { ReadyCheck, ServerConfig } from '@trazo/format'

const run = promisify(execFile)

/** The most of a body read for `contains`. */
const BODY_LIMIT = 64 * 1024

/** What one look at a `ready` URL found. */
export type Probe =
  /** Nothing answered, or an answer of 500 or more that is not the one expected (as before). */
  | { answered: false; got?: string }
  /** An answer; `ok` when it is the one expected. `got` says what it was, as "status 404". */
  | { answered: true; ok: boolean; got: string }

export function readyCheck(ready: ServerConfig['ready']): ReadyCheck {
  return typeof ready === 'string' ? { url: ready } : ready
}

/** "status 200 and a body that contains `x`": what a check expects, for messages. */
export function expected(check: ReadyCheck): string {
  const status = check.status === undefined ? 'a status below 500' : `status ${check.status}`
  return check.contains === undefined
    ? status
    : `${status} and a body that contains \`${check.contains}\``
}

/**
 * Asks the `ready` URL once, within 2 s. With neither `status` nor `contains`, any answer below
 * 500 is the one expected; `status` must be equal, and the first 64 KB of the body must contain
 * `contains` as plain text.
 */
export async function probe(check: ReadyCheck): Promise<Probe> {
  let res: Response
  try {
    res = await fetch(check.url, { signal: AbortSignal.timeout(2000) })
  } catch {
    return { answered: false }
  }
  const statusOk = check.status === undefined ? res.status < 500 : res.status === check.status
  let bodyOk = true
  if (check.contains === undefined) await res.body?.cancel().catch(() => {})
  else bodyOk = (await head(res)).includes(check.contains)
  const ok = statusOk && bodyOk
  const got = `status ${res.status}${bodyOk ? '' : ` and a body without \`${check.contains}\``}`
  return ok || res.status < 500 ? { answered: true, ok, got } : { answered: false, got }
}

/** The body's first 64 KB as text; what came before an error or the timeout, if one comes. */
async function head(res: Response): Promise<string> {
  const reader = res.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  try {
    while (size < BODY_LIMIT) {
      const { done, value } = await reader.read()
      if (done) break
      const chunk = value.subarray(0, BODY_LIMIT - size)
      size += chunk.byteLength
      text += decoder.decode(chunk, { stream: true })
    }
  } catch {
    // the timeout, or the server closed: keep what came
  } finally {
    await reader.cancel().catch(() => {})
  }
  return text + decoder.decode()
}

export interface Servers {
  /**
   * Starts each server whose `ready` URL does not answer, and waits for the answer it expects.
   * Throws when something else answers there first.
   */
  start(servers: ServerConfig[]): Promise<void>
  /** Stops the ones started here; a start still waiting gives up. Safe to call more than once. */
  stop(): Promise<void>
}

/**
 * The runner owns the signals: on Ctrl-C or SIGTERM it calls `stop()` itself, so `stop()` works
 * at any time, also while `start()` is still waiting for a server.
 */
export function createServers(dir: string, logDir: string, log: (line: string) => void): Servers {
  const started: { name: string; child: ChildProcess }[] = []
  let stopped = false
  const stop = async () => {
    stopped = true
    // Signal every group first (stopGroup sends SIGTERM before its first await), then wait: an
    // early exit must not leave a later server running.
    await Promise.all(
      started
        .splice(0)
        .reverse()
        .map((s) => stopGroup(s.child)),
    )
  }
  const start = async (servers: ServerConfig[]) => {
    for (const server of servers) {
      if (stopped) return
      const check = readyCheck(server.ready)
      const first = await probe(check)
      if (first.answered) {
        // Any process on that port counts, so say which one answered.
        const who = await whoListens(check.url)
        if (!first.ok)
          throw new Error(
            `Something else answers at ${check.url}${who ? ` (${who})` : ''}: ${first.got}, but the config expects ${expected(check)}. Stop it or change the port.`,
          )
        log(
          `server ${server.name}: already up at ${check.url}${who ? ` (${who})` : ''}; this run did not start it, and uses it as it is`,
        )
        continue
      }
      if (stopped) return
      const out = openSync(join(logDir, `server-${server.name}.log`), 'a')
      const child = spawn('sh', ['-c', server.command], {
        cwd: dir,
        detached: true, // its own process group, so its children stop with it
        stdio: ['ignore', out, out],
      })
      started.push({ name: server.name, child })
      log(`server ${server.name}: started (pid ${child.pid}), waiting for ${check.url}`)
      const timeout = server.timeout ?? 60_000
      const until = Date.now() + timeout
      let exited = false
      child.once('exit', () => {
        exited = true
      })
      let last: string | undefined
      for (;;) {
        const now = await probe(check)
        if (now.answered && now.ok) break
        last = now.got ?? last
        if (stopped) return
        if (exited)
          throw new Error(
            `The server \`${server.name}\` exited before ${check.url} answered; see server-${server.name}.log in the run folder.`,
          )
        if (Date.now() > until)
          throw new Error(
            `The server \`${server.name}\` did not answer ${check.url} within ${timeout / 1000} s${last ? `: it answered ${last}, but the config expects ${expected(check)}` : ''}.`,
          )
        await new Promise((r) => setTimeout(r, 500))
      }
      log(`server ${server.name}: up`)
    }
  }
  return {
    async start(servers) {
      try {
        await start(servers)
      } catch (e) {
        await stop()
        throw e
      }
    },
    stop,
  }
}

/**
 * The process listening on a local URL's port, as "pid 123 in /its/folder", when `lsof` can tell;
 * undefined for another host, or when it cannot.
 */
export async function whoListens(url: string): Promise<string | undefined> {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return undefined
  }
  if (!['127.0.0.1', 'localhost', '[::1]', '0.0.0.0'].includes(u.hostname)) return undefined
  const port = u.port || (u.protocol === 'https:' ? '443' : '80')
  try {
    const pids = await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], {
      timeout: 3000,
    })
    const pid = pids.stdout.trim().split('\n')[0]
    if (!pid) return undefined
    const cwd = await run('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn'], { timeout: 3000 })
      .then((r) => /^n(.+)$/m.exec(r.stdout)?.[1])
      .catch(() => undefined)
    return cwd ? `pid ${pid} in ${cwd}` : `pid ${pid}`
  } catch {
    return undefined
  }
}

async function stopGroup(child: ChildProcess): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null) return
  const pid = child.pid
  const exited = new Promise<void>((r) => child.once('exit', () => r()))
  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    return
  }
  // Cleared once the group exits: a pending timer would keep the run's process alive up to 5 s.
  let late: ReturnType<typeof setTimeout> | undefined
  const timer = new Promise<'late'>((r) => {
    late = setTimeout(() => r('late'), 5000)
  })
  const first = await Promise.race([exited, timer])
  clearTimeout(late)
  if (first === 'late') {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      /* already gone */
    }
  }
}
