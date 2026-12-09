// `trazo runs [--platform p] [--limit n]`: runs, newest first.

import { open, positiveInt } from './context.ts'
import { EXIT, printJson, UsageError } from './output.ts'

export interface RunsArgs {
  platform?: string
  limit?: string
  config?: string
  env?: string // `--env`: the environment whose store is read
  json: boolean
  cwd: string
}

const platforms = ['ios', 'android', 'web']

export async function runsCommand(args: RunsArgs): Promise<number> {
  if (args.platform !== undefined && !platforms.includes(args.platform))
    throw new UsageError('--platform is ios, android or web.')
  const limit = positiveInt(args.limit, 'limit') ?? 20
  const { store } = open(args.config, args.cwd, args.env)
  try {
    const runs = store
      .runs()
      .filter((r) => args.platform === undefined || r.platform === args.platform)
      .slice(0, limit)
      .map((r) => ({
        id: r.id,
        started: r.started,
        finished: r.finished,
        platform: r.platform,
        result: r.result, // ok, failed, interrupted, or running while its process lives
        flows: store.flowRuns(r.id).map((f) => ({ flow: f.flow, result: f.result })),
        commits: store.commits(r.id),
      }))
    if (args.json) printJson({ ok: true, runs })
    else
      for (const r of runs) {
        const notOk = (['failed', 'interrupted', 'running'] as const)
          .map((word) => {
            const names = r.flows.filter((f) => f.result === word).map((f) => f.flow)
            return names.length ? `${word}: ${names.join(', ')}` : ''
          })
          .filter(Boolean)
        const flows = `${r.flows.length} flow${r.flows.length === 1 ? '' : 's'}${notOk.length ? ` (${notOk.join('; ')})` : ''}`
        const commits = r.commits
          .map((c) => `${c.repo}@${c.commit.slice(0, 7)}${c.dirty ? '+dirty' : ''}`)
          .join(' ')
        console.log(`${r.id} ${r.started} ${r.platform} ${r.result} ${flows} ${commits}`.trim())
      }
    return EXIT.ok
  } finally {
    store.close()
  }
}
