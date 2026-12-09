// `trazo why <target/screen> [--profile p]`: the baseline (the accepted capture, else the
// screen's first capture), the last run whose capture had no pixel region against it, the latest
// run, and for each repo in the config the commits between those two runs (spec 6.10).

import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { diffScreen, isBaseline, type ScreenCapture } from '@trazo/diff'
import type { Store } from '@trazo/store'
import {
  loader,
  noRegion,
  open,
  profilesOf,
  screenName,
  toCapture,
  type Visit,
  visitsOf,
} from './context.ts'
import { EXIT, printJson, UsageError } from './output.ts'

const exec = promisify(execFile)

/** `git log --oneline from..to` in a repo, newest first; [] when both are the same commit. */
export async function commitLog(dir: string, from: string, to: string): Promise<string[]> {
  if (from === to) return []
  const { stdout } = await exec('git', ['-C', dir, 'log', '--oneline', `${from}..${to}`], {
    timeout: 30_000,
  })
  return stdout.split('\n').filter(Boolean)
}

export interface WhyArgs {
  screen?: string
  profile?: string
  config?: string
  env?: string // `--env`: the environment whose store is read
  json: boolean
  cwd: string
}

interface Baseline {
  kind: 'accepted' | 'first'
  capture: ScreenCapture
  image: string
  run?: string // the run it came from (an accepted row from before runs were kept has none)
  flow?: string
  visit?: number
  at: string
}

async function whyProfile(
  store: Store,
  repos: Record<string, string>,
  configDir: string,
  target: string,
  screen: string,
  profile: string,
  visits: Visit[],
) {
  const load = loader(store)
  const accepted = store.accepted(target, screen, profile)
  // A loading, error or not-found capture is never a baseline (spec 6.5), and never matches one.
  const first = visits.find((v) => isBaseline(v.row.status) && toCapture(v.row))
  let baseline: Baseline | undefined
  // The visit the accepted capture came from, so the latest run's same visit is compared first.
  const from = accepted?.run
    ? visits.find((v) => v.row.run === accepted.run && v.row.image === accepted.image)
    : undefined
  if (accepted?.tree)
    baseline = {
      ...(from ? { run: from.row.run, flow: from.flow, visit: from.visit } : {}),
      kind: 'accepted',
      capture: {
        target,
        screen,
        image: accepted.image,
        tree: accepted.tree,
        masks: [],
        replaces: [],
        platform: visits[0]?.row.platform ?? '',
      },
      image: store.path(accepted.image, 'png'),
      at: accepted.at,
    }
  else if (first) {
    const capture = toCapture(first.row) as ScreenCapture
    baseline = {
      kind: 'first',
      capture,
      image: store.path(capture.image, 'png'),
      run: first.row.run,
      flow: first.flow,
      visit: first.visit,
      at: first.row.started,
    }
  }
  if (!baseline) return undefined

  // Runs newest first; in each, the visit of the baseline's flow and visit number first.
  const runs = [...new Set(visits.map((v) => v.row.run))].reverse()
  const ordered = (run: string) =>
    visits
      .filter((v) => v.row.run === run)
      .sort(
        (x, y) =>
          Number(y.flow === baseline.flow && y.visit === baseline.visit) -
          Number(x.flow === baseline.flow && x.visit === baseline.visit),
      )
  const matches = async (v: Visit) => {
    const c = isBaseline(v.row.status) ? toCapture(v.row) : undefined
    if (!c) return { ok: false, sentences: [] as string[] }
    if (c.image === baseline.capture.image) return { ok: true, sentences: [] as string[] }
    const d = await diffScreen(baseline.capture, c, load)
    return { ok: noRegion(d), sentences: d.sentences }
  }

  const latestRun = runs[0] as string
  const latestVisit = ordered(latestRun)[0] as Visit
  const latestDiff = await matches(latestVisit)
  let lastMatch: Visit | undefined
  for (const run of runs) {
    for (const v of ordered(run))
      if ((await matches(v)).ok) {
        lastMatch = v
        break
      }
    if (lastMatch) break
  }

  // Commits from the last matching run (else the screen's first run) to the latest run.
  const fromRun = lastMatch?.row.run ?? (visits[0] as Visit).row.run
  const thenCommits = store.commits(fromRun)
  const nowCommits = store.commits(latestRun)
  const commits = []
  for (const [repo, folder] of Object.entries(repos)) {
    const from = thenCommits.find((c) => c.repo === repo)
    const to = nowCommits.find((c) => c.repo === repo)
    if (!from || !to) {
      commits.push({ repo, from: from?.commit ?? null, to: to?.commit ?? null, log: [] })
      continue
    }
    try {
      const log = await commitLog(resolve(configDir, folder), from.commit, to.commit)
      commits.push({ repo, from: from.commit, to: to.commit, dirty: to.dirty, log })
    } catch (e) {
      commits.push({
        repo,
        from: from.commit,
        to: to.commit,
        log: [],
        error: e instanceof Error ? e.message.split('\n')[0] : String(e),
      })
    }
  }

  const { capture: _, ...base } = baseline
  const visitOut = (v: Visit) => ({
    run: v.row.run,
    started: v.row.started,
    flow: v.flow,
    visit: v.visit,
    result: v.row.result,
    ...(v.row.status !== 'ok' ? { status: v.row.status } : {}),
    image: store.path(v.row.image as string, 'png'),
  })
  return {
    profile,
    baseline: base,
    lastMatch: lastMatch ? visitOut(lastMatch) : null,
    latest: { ...visitOut(latestVisit), matches: latestDiff.ok, sentences: latestDiff.sentences },
    commitsFrom: fromRun,
    commits,
    labels: store.labels(target, screen, profile),
  }
}

export async function whyCommand(args: WhyArgs): Promise<number> {
  const { target, screen } = screenName(args.screen)
  const { config, store } = open(args.config, args.cwd, args.env)
  try {
    const all = visitsOf(store, target, screen, args.profile)
    if (all.length === 0)
      throw new UsageError(
        `No capture of \`${target}/${screen}\`${args.profile ? ` on ${args.profile}` : ''}; \`trazo screens\` lists the known screens.`,
      )
    const profiles = []
    for (const profile of profilesOf(all)) {
      const p = await whyProfile(
        store,
        config.repos,
        config.dir,
        target,
        screen,
        profile,
        all.filter((v) => v.row.profile === profile),
      )
      if (p) profiles.push(p)
    }
    const exit = profiles.some(
      (p) =>
        p.latest.result === 'failed' ||
        p.labels.some((l) => l.verdict === 'bug' && l.runB === p.latest.run),
    )
      ? EXIT.failed
      : EXIT.ok
    if (args.json) printJson({ ok: exit === EXIT.ok, screen: `${target}/${screen}`, profiles })
    else
      for (const p of profiles) {
        console.log(`${target}/${screen} ${p.profile}`)
        console.log(
          `  baseline: ${p.baseline.kind === 'accepted' ? `accepted ${p.baseline.at}` : `first capture, run ${p.baseline.run} (${p.baseline.flow}#${p.baseline.visit})`}`,
        )
        console.log(
          `  last run with no region against it: ${p.lastMatch ? `${p.lastMatch.run} (${p.lastMatch.flow}#${p.lastMatch.visit})` : 'none'}`,
        )
        console.log(
          `  latest: ${p.latest.run} ${p.latest.result}, ${p.latest.matches ? 'matches the baseline' : 'status' in p.latest && !isBaseline(p.latest.status) ? `shows ${p.latest.status}, not compared` : `differs: ${p.latest.sentences.join('; ') || 'pixels only'}`}`,
        )
        for (const c of p.commits) {
          const range = `${c.from?.slice(0, 7) ?? '?'}..${c.to?.slice(0, 7) ?? '?'}`
          const note =
            ('error' in c ? ` (${c.error})` : c.log.length === 0 ? ' (no commits)' : '') +
            ('dirty' in c && c.dirty ? ' (the latest run had uncommitted changes)' : '')
          console.log(`  ${c.repo} ${range}${note}`)
          for (const l of c.log) console.log(`    ${l}`)
        }
      }
    return exit
  } finally {
    store.close()
  }
}
