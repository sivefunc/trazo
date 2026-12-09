// `trazo history <target/screen> [--profile p]`: the screen's captures over runs, each compared
// with the same visit of the same flow in the run before it that captured one.

import { diffScreen, isBaseline } from '@trazo/diff'
import { loader, open, profilesOf, screenName, toCapture, type Visit, visitsOf } from './context.ts'
import { EXIT, printJson, UsageError } from './output.ts'

export interface HistoryArgs {
  screen?: string
  profile?: string
  config?: string
  env?: string // `--env`: the environment whose store is read
  json: boolean
  cwd: string
}

export async function historyCommand(args: HistoryArgs): Promise<number> {
  const { target, screen } = screenName(args.screen)
  const { store } = open(args.config, args.cwd, args.env)
  try {
    const all = visitsOf(store, target, screen, args.profile)
    if (all.length === 0)
      throw new UsageError(
        `No capture of \`${target}/${screen}\`${args.profile ? ` on ${args.profile}` : ''}; \`trazo screens\` lists the known screens.`,
      )
    const load = loader(store)
    const profiles = []
    let exit: number = EXIT.ok
    for (const profile of profilesOf(all)) {
      const visits = all.filter((v) => v.row.profile === profile)
      const captures = []
      for (const [i, v] of visits.entries()) {
        const prev: Visit | undefined = visits
          .slice(0, i)
          .reverse()
          .find(
            (p) =>
              p.flow === v.flow &&
              p.visit === v.visit &&
              p.row.run !== v.row.run &&
              isBaseline(p.row.status),
          )
        let differs: boolean | null = null
        let sentences: string[] = []
        const a = prev && toCapture(prev.row)
        // A loading, error or not-found capture is not compared (spec 6.5): its status says what it is.
        const b = isBaseline(v.row.status) ? toCapture(v.row) : undefined
        if (b && prev && prev.row.image === v.row.image) differs = false
        else if (a && b) {
          const d = await diffScreen(a, b, load)
          sentences = d.sentences
          differs =
            d.pixels.changed.length > 0 ||
            d.pixels.moved.length > 0 ||
            d.pixels.sizeChanged ||
            d.tree.length > 0
        }
        captures.push({
          run: v.row.run,
          started: v.row.started,
          flow: v.flow,
          visit: v.visit,
          step: v.row.index,
          result: v.row.result,
          ...(v.row.status !== 'ok' ? { status: v.row.status } : {}),
          ...(v.row.error ? { error: v.row.error } : {}),
          image: store.path(v.row.image as string, 'png'),
          ...(v.row.tree ? { tree: store.path(v.row.tree, 'json') } : {}),
          previous: prev?.row.run ?? null,
          differs,
          ...(sentences.length ? { sentences } : {}),
        })
      }
      const latest = visits.at(-1)
      const labels = store.labels(target, screen, profile)
      if (
        latest &&
        (latest.row.result === 'failed' ||
          labels.some((l) => l.verdict === 'bug' && l.runB === latest.row.run))
      )
        exit = EXIT.failed
      profiles.push({ profile, captures, labels })
    }
    if (args.json) printJson({ ok: exit === EXIT.ok, screen: `${target}/${screen}`, profiles })
    else
      for (const p of profiles) {
        console.log(`${target}/${screen} ${p.profile}`)
        for (const c of p.captures) {
          const vs =
            c.differs === null
              ? c.previous === null
                ? 'first'
                : 'not compared'
              : c.differs
                ? `differs from ${c.previous}${c.sentences ? `: ${c.sentences.join('; ')}` : ''}`
                : `same as ${c.previous}`
          const shows = 'status' in c ? ` shows ${c.status}` : ''
          console.log(
            `  ${c.run} ${c.flow}#${c.visit} step ${c.step} ${c.result}${shows} ${c.image} ${vs}`,
          )
        }
        for (const l of p.labels)
          console.log(`  label ${l.verdict} ${l.runA}..${l.runB} by ${l.labeledBy}: ${l.reason}`)
      }
    return exit
  } finally {
    store.close()
  }
}
