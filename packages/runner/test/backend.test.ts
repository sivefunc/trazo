// biome-ignore-all lint/suspicious/noTemplateCurlyInString: flow files write values as ${name}, in plain strings.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { ResolvedStep, TargetConfig } from '@trazo/format'
import { runBackend } from '../src/backend.ts'
import { fillStep, shellQuote } from '../src/values.ts'

const at = { file: 'x.flow.yaml', line: 3, col: 5 }
const target = { name: 'api', kind: 'backend' } as TargetConfig

test('a value in run: is one shell word, whatever it holds', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-backend-'))
  try {
    const step: ResolvedStep = { on: 'api', flow: 'f', index: 1, at, run: 'printf %s ${v} > out' }
    for (const v of ["it's; touch pwned", '$(touch pwned)', 'a b  c', '`touch pwned`']) {
      const filled = fillStep(step, { v }, new Map())
      assert.equal(filled.run, `printf %s ${shellQuote(v)} > out`)
      const r = await runBackend(filled, target, dir)
      assert.equal(r.ok, true, r.error)
      assert.equal(readFileSync(join(dir, 'out'), 'utf8'), v)
      assert.equal(existsSync(join(dir, 'pwned')), false)
    }
    // Only run: is quoted; a value in a URL or a path goes in as it is.
    const open = fillStep(
      { on: 'site', flow: 'f', index: 2, at, open: '/r/${v}' },
      { v: 'a b' },
      new Map(),
    )
    assert.equal(open.open, '/r/a b')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a run: command that does not end is stopped, with what it started', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-backend-'))
  try {
    const step: ResolvedStep = {
      on: 'api',
      flow: 'f',
      index: 1,
      at,
      run: 'echo started; sleep 30 & echo $! > child; wait',
    }
    const started = Date.now()
    const r = await runBackend(step, target, dir, 300)
    assert.ok(Date.now() - started < 5000)
    assert.equal(r.ok, false)
    assert.match(r.error ?? '', /did not end within 0\.3 s and was stopped: started$/)
    const child = Number(readFileSync(join(dir, 'child'), 'utf8'))
    assert.throws(() => process.kill(child, 0), { code: 'ESRCH' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
