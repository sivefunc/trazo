import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { repoLogs } from '../src/model/commits.ts'
import type { ModelRun } from '../src/model/types.ts'

test('the commits between recorded commits: once per pair, newest first, errors kept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-git-'))
  try {
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', dir, ...args], {
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'test',
          GIT_AUTHOR_EMAIL: 'test@example.com',
          GIT_COMMITTER_NAME: 'test',
          GIT_COMMITTER_EMAIL: 'test@example.com',
        },
      }).trim()
    git('init', '-q')
    const ids: string[] = []
    for (const n of ['one', 'two', 'three']) {
      writeFileSync(join(dir, 'f.txt'), n)
      git('add', 'f.txt')
      git('commit', '-q', '-m', `commit ${n}`)
      ids.push(git('rev-parse', 'HEAD'))
    }
    const [c1, , c3] = ids as [string, string, string]
    const run = (id: string, commit: string): ModelRun => ({
      id,
      started: id,
      platform: 'web',
      result: 'ok',
      commits: [{ repo: 'app', commit, dirty: false }],
      flows: [],
    })
    // c1, c1, c3, c1, c3: the pair c1 → c3 is read once; c3 → c1 goes back and lists nothing.
    const logs = await repoLogs(
      [run('1', c1), run('2', c1), run('3', c3), run('4', c1), run('5', c3)],
      { app: dir },
    )
    assert.deepEqual(
      logs.map((l) => [l.from, l.to, l.commits.map((c) => c.subject)]),
      [
        [c1, c3, ['commit three', 'commit two']],
        [c3, c1, []],
      ],
    )
    const missing = await repoLogs([run('1', c1), run('2', 'f'.repeat(40))], { app: dir })
    assert.equal(missing[0]?.commits.length, 0)
    assert.ok(missing[0]?.error)
    const gone = await repoLogs([run('1', c1), run('2', c3)], {})
    assert.match(gone[0]?.error ?? '', /not in the config/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
