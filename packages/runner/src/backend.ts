// Backend steps run in the runner, not in a provider: `call:` is an HTTP call, `run:` a shell
// command in the config's folder. Both give up after a time: a call after its `timeout` (60 s when
// left out), a command after RUN_TIMEOUT_MS, when the command and everything it started are stopped.

import { spawn } from 'node:child_process'
import type { ResolvedStep, TargetConfig } from '@trazo/format'

export const CALL_TIMEOUT_MS = 60_000
export const RUN_TIMEOUT_MS = 120_000

export interface BackendResult {
  ok: boolean
  error?: string
  ms: number
  json?: unknown // the answer of a `call:`, when it is JSON
}

export async function runBackend(
  step: ResolvedStep,
  target: TargetConfig,
  configDir: string,
  runTimeoutMs = RUN_TIMEOUT_MS,
): Promise<BackendResult> {
  const started = Date.now()
  const done = (r: Omit<BackendResult, 'ms'>): BackendResult => ({ ...r, ms: Date.now() - started })
  if (step.call) {
    // `wait`: an error answer is asked again every WAIT_EVERY_MS until `wait` ms have gone by.
    const until = started + (step.call.wait ?? 0)
    for (;;) {
      const r = await call(step.call, target)
      if (r.ok || r.answered !== true || Date.now() + WAIT_EVERY_MS > until) return done(r)
      await new Promise((resolve) => setTimeout(resolve, WAIT_EVERY_MS))
    }
  }
  if (step.run !== undefined) {
    const { code, lines, timedOut } = await shell(step.run, configDir, runTimeoutMs)
    if (timedOut) {
      const tail = lines.length === 0 ? '' : `: ${lines.slice(-20).join('\n')}`
      return done({
        ok: false,
        error: `\`${step.run}\` did not end within ${runTimeoutMs / 1000} s and was stopped${tail}`,
      })
    }
    if (code === 0) return done({ ok: true })
    return done({
      ok: false,
      error: `\`${step.run}\` exited with ${code}: ${lines.slice(-20).join('\n')}`,
    })
  }
  return done({ ok: false, error: 'A backend step needs `call:` or `run:`.' })
}

// The commands still running. Their own process group does not get the terminal's Ctrl-C, so
// they are stopped when the runner exits.
const live = new Set<number>()
let hooked = false
function stopLive(): void {
  for (const pid of live)
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {}
}

function shell(
  command: string,
  cwd: string,
  timeoutMs: number,
): Promise<{ code: number; lines: string[]; timedOut: boolean }> {
  return new Promise((resolve) => {
    // Its own process group, so a timeout stops the command and whatever it started.
    const child = spawn('sh', ['-c', command], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    })
    if (child.pid !== undefined) live.add(child.pid)
    if (!hooked) {
      hooked = true
      process.once('exit', stopLive)
    }
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try {
        if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }, timeoutMs)
    let out = ''
    child.stdout.on('data', (d: Buffer) => {
      out += d.toString()
    })
    child.stderr.on('data', (d: Buffer) => {
      out += d.toString()
    })
    const finish = (code: number) => {
      clearTimeout(timer)
      if (child.pid !== undefined) live.delete(child.pid)
      resolve({ code, lines: out.split('\n').filter((l) => l.trim() !== ''), timedOut })
    }
    child.on('error', () => finish(127))
    child.on('close', (code) => finish(code ?? 1))
  })
}

const WAIT_EVERY_MS = 500

type CallResult = Omit<BackendResult, 'ms'> & { answered?: boolean }

/** One HTTP call. `answered`: the backend answered with an error status (`wait` asks again then). */
async function call(
  spec: NonNullable<ResolvedStep['call']>,
  target: TargetConfig,
): Promise<CallResult> {
  const { method, path, body, timeout = CALL_TIMEOUT_MS } = spec
  const url = `${(target.url ?? '').replace(/\/$/, '')}/${path.replace(/^\//, '')}`
  let res: Response
  try {
    res = await fetch(url, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeout),
    })
  } catch (e) {
    if ((e as { name?: unknown } | null)?.name === 'TimeoutError')
      return {
        ok: false,
        error: `${method} ${path} got no answer from ${url} within ${timeout / 1000} s (the call's \`timeout\`).`,
      }
    const cause = e instanceof Error && e.cause instanceof Error ? e.cause.message : String(e)
    return { ok: false, error: `${method} ${path} got no answer from ${url}: ${cause}.` }
  }
  let text: string
  try {
    text = await res.text()
  } catch (e) {
    const cause = e instanceof Error ? e.message : String(e)
    return {
      ok: false,
      error: `${method} ${path} answered ${res.status}, but its body could not be read: ${cause}.`,
    }
  }
  if (res.status >= 400) {
    const answer = text.trim() === '' ? '' : `: ${text.slice(0, 200)}`
    return { ok: false, answered: true, error: `${method} ${path} answered ${res.status}${answer}` }
  }
  let json: unknown
  try {
    json = text.trim() === '' ? undefined : JSON.parse(text)
  } catch {
    json = undefined
  }
  return json === undefined ? { ok: true } : { ok: true, json }
}
