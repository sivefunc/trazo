// Backend steps run in the runner, not in a provider: `call:` is an HTTP call, `run:` a shell
// command in the config's folder.

import { spawn } from 'node:child_process'
import type { ResolvedStep, TargetConfig } from '@trazo/format'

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
): Promise<BackendResult> {
  const started = Date.now()
  const done = (r: Omit<BackendResult, 'ms'>): BackendResult => ({ ...r, ms: Date.now() - started })
  if (step.call) {
    const { method, path, body } = step.call
    const url = `${(target.url ?? '').replace(/\/$/, '')}/${path.replace(/^\//, '')}`
    let res: Response
    try {
      res = await fetch(url, {
        method,
        ...(body === undefined
          ? {}
          : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(60_000),
      })
    } catch (e) {
      const cause = e instanceof Error && e.cause instanceof Error ? e.cause.message : String(e)
      return done({ ok: false, error: `${method} ${path} got no answer from ${url}: ${cause}.` })
    }
    const text = await res.text()
    if (res.status >= 400) {
      const answer = text.trim() === '' ? '' : `: ${text.slice(0, 200)}`
      return done({ ok: false, error: `${method} ${path} answered ${res.status}${answer}` })
    }
    let json: unknown
    try {
      json = text.trim() === '' ? undefined : JSON.parse(text)
    } catch {
      json = undefined
    }
    return done(json === undefined ? { ok: true } : { ok: true, json })
  }
  if (step.run !== undefined) {
    const { code, lines } = await shell(step.run, configDir)
    if (code === 0) return done({ ok: true })
    return done({
      ok: false,
      error: `\`${step.run}\` exited with ${code}: ${lines.slice(-20).join('\n')}`,
    })
  }
  return done({ ok: false, error: 'A backend step needs `call:` or `run:`.' })
}

function shell(command: string, cwd: string): Promise<{ code: number; lines: string[] }> {
  return new Promise((resolve) => {
    const child = spawn('sh', ['-c', command], { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d: Buffer) => {
      out += d.toString()
    })
    child.stderr.on('data', (d: Buffer) => {
      out += d.toString()
    })
    const finish = (code: number) =>
      resolve({ code, lines: out.split('\n').filter((l) => l.trim() !== '') })
    child.on('error', () => finish(127))
    child.on('close', (code) => finish(code ?? 1))
  })
}
