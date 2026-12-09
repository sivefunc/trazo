// `trazo label <target/screen> intended|bug --reason "…" --runs <runA> <runB> [--by agent|person]
// [--profile p]`: writes one verdict about the change between two runs. There is no accept
// command: only a person accepts, from the local viewer (spec 6.8).

import { open, screenName } from './context.ts'
import { EXIT, printJson, UsageError } from './output.ts'

export interface LabelArgs {
  screen?: string
  verdict?: string
  reason?: string
  runs: string[]
  by?: string
  profile?: string
  config?: string
  env?: string // `--env`: the environment whose store is read
  json: boolean
  cwd: string
}

export async function labelCommand(args: LabelArgs): Promise<number> {
  const { target, screen } = screenName(args.screen)
  const verdict = args.verdict
  if (verdict !== 'intended' && verdict !== 'bug')
    throw new UsageError('The verdict is `intended` or `bug`.')
  const reason = args.reason?.trim()
  if (!reason) throw new UsageError('Give the reason: --reason "…".')
  if (args.runs.length !== 2) throw new UsageError('Name the two runs: --runs <runA> <runB>.')
  const by = args.by ?? 'agent'
  if (by !== 'agent' && by !== 'person') throw new UsageError('--by is `agent` or `person`.')
  const [runA, runB] = args.runs as [string, string]

  const { store } = open(args.config, args.cwd, args.env)
  try {
    for (const id of [runA, runB])
      if (!store.run(id))
        throw new UsageError(`There is no run \`${id}\`; \`trazo runs\` lists them.`)
    // The profile: given, else the one the screen was captured on in run B (or A, if B lost it).
    const seen = (run: string) => [
      ...new Set(
        store
          .captures(target, screen)
          .filter((c) => c.run === run && c.profile)
          .map((c) => c.profile as string),
      ),
    ]
    const found = seen(runB).length > 0 ? seen(runB) : seen(runA)
    if (found.length === 0) throw new UsageError(`Neither run captured \`${target}/${screen}\`.`)
    let profile = args.profile
    if (profile === undefined) {
      if (found.length > 1)
        throw new UsageError(`The screen was captured on ${found.join(', ')}; pass --profile.`)
      profile = found[0] as string
    } else if (!found.includes(profile))
      throw new UsageError(`Neither run captured \`${target}/${screen}\` on ${profile}.`)

    const label = {
      target,
      screen,
      profile,
      runA,
      runB,
      verdict: verdict as 'intended' | 'bug',
      reason,
      labeledBy: by,
      at: new Date().toISOString(),
    }
    store.addLabel(label)
    if (args.json) printJson({ ok: true, label })
    else
      console.log(`Labeled ${target}/${screen} ${profile} ${runA}..${runB} ${verdict}: ${reason}`)
    return EXIT.ok
  } finally {
    store.close()
  }
}
