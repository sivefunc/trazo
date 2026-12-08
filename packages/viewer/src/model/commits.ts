// The commits between two recorded commits of a repo, read with `git log` when the model is
// built, so a published model keeps them (spec 6.9: the screen page shows the commits between
// any two captures).

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { ModelRun, RepoLog } from './types.ts'

const exec = promisify(execFile)

/** `git log from..to` in a repo, newest first. */
async function gitLog(dir: string, from: string, to: string): Promise<RepoLog['commits']> {
  const { stdout } = await exec(
    'git',
    ['-C', dir, 'log', '--format=%H%x09%s', '--no-color', `${from}..${to}`],
    { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
  )
  return stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t')
      return { id: line.slice(0, tab), subject: line.slice(tab + 1) }
    })
}

/**
 * For each repo, every pair of consecutive different commits the runs recorded (runs in time
 * order), with the commits between them. `repos`: repo name → its folder.
 */
export async function repoLogs(
  runs: ModelRun[],
  repos: Record<string, string>,
): Promise<RepoLog[]> {
  const pairs: { repo: string; from: string; to: string }[] = []
  const last = new Map<string, string>()
  const seen = new Set<string>()
  for (const r of runs)
    for (const c of r.commits) {
      const prev = last.get(c.repo)
      last.set(c.repo, c.commit)
      if (!prev || prev === c.commit) continue
      const key = `${c.repo}|${prev}|${c.commit}`
      if (seen.has(key)) continue
      seen.add(key)
      pairs.push({ repo: c.repo, from: prev, to: c.commit })
    }
  return Promise.all(
    pairs.map(async (p): Promise<RepoLog> => {
      const dir = repos[p.repo]
      if (!dir) return { ...p, commits: [], error: 'The repo is not in the config any more.' }
      try {
        return { ...p, commits: await gitLog(dir, p.from, p.to) }
      } catch {
        // A fixed sentence: git's own text names folders on this machine, and the model is published.
        return { ...p, commits: [], error: `git log failed in the repo ${p.repo}.` }
      }
    }),
  )
}
