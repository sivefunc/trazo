import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { commitLog } from '../src/why.ts'

test("why's commit range: the commits after the matching run, up to the latest", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-why-'))
  try {
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
        { encoding: 'utf8' },
      ).trim()
    git('init', '-q')
    const commits: string[] = []
    for (const n of [1, 2, 3]) {
      writeFileSync(join(dir, 'file.txt'), `${n}\n`)
      git('add', 'file.txt')
      git('commit', '-q', '-m', `change ${n}`)
      commits.push(git('rev-parse', 'HEAD'))
    }
    const [c1, c2, c3] = commits as [string, string, string]
    const log = await commitLog(dir, c1, c3)
    assert.deepEqual(
      log.map((l) => l.replace(/^[0-9a-f]+ /, '')),
      ['change 3', 'change 2'],
    )
    assert.ok(log[0]?.startsWith(c3.slice(0, 7)))
    assert.deepEqual(await commitLog(dir, c2, c2), [])
    assert.deepEqual(await commitLog(dir, c3, c3), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
