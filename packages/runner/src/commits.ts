// The commit of every repo the config lists, recorded with each run.

import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export interface Commit {
  repo: string
  commit: string
  branch: string
  dirty: boolean
}

async function git(dir: string, args: string[]): Promise<string> {
  const { stdout } = await exec('git', ['-C', dir, ...args], { timeout: 30_000 })
  return stdout.trim()
}

export async function commits(
  repos: Record<string, string>,
  configDir: string,
  log: (line: string) => void,
): Promise<Commit[]> {
  const out: Commit[] = []
  for (const [repo, folder] of Object.entries(repos)) {
    const dir = resolve(configDir, folder)
    try {
      const [commit, branch, status] = await Promise.all([
        git(dir, ['rev-parse', 'HEAD']),
        git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']),
        git(dir, ['status', '--porcelain']),
      ])
      out.push({ repo, commit, branch, dirty: status !== '' })
    } catch {
      log(`repo ${repo}: ${dir} is not a git repository with a commit; not recorded`)
    }
  }
  return out
}
