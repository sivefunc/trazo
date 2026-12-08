// What the CLI prints. One plain sentence per problem; `--json` prints data instead.

import { relative } from 'node:path'
import type { Diagnostic } from '@trazo/format'
import type { StepRecord } from '@trazo/runner'

export const EXIT = { ok: 0, failed: 1, invalid: 2 } as const

export class UsageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UsageError'
  }
}

export function diagnosticLine(d: Diagnostic, cwd: string): string {
  return `${relative(cwd, d.file) || d.file}:${d.line}:${d.col} ${d.severity}: ${d.message}`
}

export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`
}

export function stepLine(s: StepRecord): string {
  const where = `${s.target}${s.screen ? `/${s.screen}` : ''}`
  if (s.result === 'not-run') return `- ${s.index} ${where} not run`
  const mark = s.result === 'ok' ? '✓' : '✗'
  return `${mark} ${s.index} ${where} ${seconds(s.ms)}${s.error ? ` ${s.error}` : ''}`
}

export function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}
