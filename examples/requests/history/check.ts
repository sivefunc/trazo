#!/usr/bin/env node
// For each row of the catalog's versions table, what Trazo reports and whether it is what the row
// says. It reads the runs that `run.ts` recorded in <store>/history.json and asks the CLI (`trazo
// diff --json`), as an agent would. Phone rows compare with runs made by hand when no version 1 run
// of that platform was recorded.
//
//   node examples/requests/history/check.ts
//
// Prints a Markdown table. Exit 0 when every row passes, 1 when a row fails, 2 when a row has no
// runs yet (the line says which command makes them).

import { execFile } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { type HistoryRun, readHistory, versionTrouble } from './run.ts'

const exec = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const sample = dirname(here)
const cli = join(dirname(dirname(sample)), 'packages/cli/src/main.ts')
const config = join(sample, 'flows.config.yaml')

type Rect = [number, number, number, number]
interface Capture {
  image: string
  masks: Rect[]
}
interface TreeChange {
  kind: string
  id?: string
  role: string
  from?: string
  to?: string
}
interface Item {
  kind: string
  screen?: string
  from?: string | string[]
  to?: string | string[]
  sentences?: string[]
  tree?: TreeChange[]
  changed?: Rect[]
  moved?: { from: Rect; to: Rect; dx: number; dy: number }[]
  a?: Capture
  b?: Capture
}
interface FlowDiff {
  flow: string
  profile: string
  a: { result: string } | null
  b: { result: string; failedStep?: { index: number; screen?: string; error: string } } | null
  items: Item[]
}

async function trazo(args: string[]): Promise<unknown> {
  try {
    const { stdout } = await exec(process.execPath, [cli, ...args, '--config', config, '--json'], {
      maxBuffer: 64 * 1024 * 1024,
    })
    return JSON.parse(stdout)
  } catch (e) {
    // Exit 1 still prints JSON (a failed run, or a bug label).
    const out = (e as { stdout?: string }).stdout
    if (out) return JSON.parse(out)
    throw e
  }
}

async function diff(a: string, b: string, flow: string): Promise<FlowDiff[]> {
  const out = (await trazo(['diff', a, b, '--flow', flow])) as { flows?: FlowDiff[] }
  // An error (unknown run, missing object) must not quietly drop the row.
  if (!Array.isArray(out.flows))
    throw new Error(`trazo diff ${a} ${b} --flow ${flow} gave no flows: ${JSON.stringify(out)}`)
  return out.flows
}

const history = readHistory()
const recorded = new Set(history.map((h) => h.runId))
interface RunInfo {
  id: string
  platform: string
  result: string
  flows: { flow: string; result: string }[]
}
let storeRuns: RunInfo[] | undefined
async function allRuns(): Promise<RunInfo[]> {
  storeRuns ??= ((await trazo(['runs', '--limit', '100000'])) as { runs: RunInfo[] }).runs
  return storeRuns
}

/** A run that ended: `ok` or `failed`. An `interrupted` run (a signal, a kill -9, a crash) or one
 * still `running` did not finish its flows, so no row reads it. */
const finished = (r: RunInfo | undefined) => r?.result === 'ok' || r?.result === 'failed'

/** The newest recorded run of a version that ran the flow, or, for version 1 on a phone, the
 * newest finished run of that platform that `run.ts` did not record (runs made by hand) and that
 * ran the flow. `trouble`: the run's app did not run that version, or it was not recorded. */
async function runOf(
  version: number,
  platform: string,
  flow: string,
  viewport?: string,
): Promise<{ id: string; trouble?: string } | undefined> {
  const byId = new Map((await allRuns()).map((r) => [r.id, r]))
  const found = history
    .filter(
      (h: HistoryRun) =>
        h.version === version &&
        h.platform === platform &&
        h.viewport === viewport &&
        h.flows.includes(flow) &&
        finished(byId.get(h.runId)),
    )
    .at(-1)
  if (found) {
    const trouble = versionTrouble(found)
    return { id: found.runId, ...(trouble ? { trouble } : {}) }
  }
  if (version !== 1 || platform === 'web') return undefined
  const id = (await allRuns()).find(
    (r) =>
      r.platform === platform &&
      finished(r) &&
      !recorded.has(r.id) &&
      r.flows.some((f) => f.flow === flow),
  )?.id
  return id ? { id } : undefined
}

const inter = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) *
  Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]))

interface Row {
  version: number
  says: string
  reported: string[]
  pass: boolean | 'no runs'
}

const rows: Row[] = []
const missing = (version: number, says: string, command: string): Row => ({
  version,
  says,
  reported: [`no run yet: \`${command}\``],
  pass: 'no runs',
})
const web = (v: string) => `node examples/requests/history/run.ts --platform web --versions ${v}`
const phone = (p: string, v: number, flow: string) =>
  `node examples/requests/history/run.ts --platform ${p} --device <id> --versions ${v} --flow ${flow}`

/** Runs of two versions of one flow, diffed; undefined (and a missing row) when a run is missing. */
async function pair(
  row: { version: number; says: string },
  platform: string,
  flow: string,
  va: number,
  vb: number,
  viewport?: string,
): Promise<FlowDiff[] | undefined> {
  const a = await runOf(va, platform, flow, viewport)
  const b = await runOf(vb, platform, flow, viewport)
  // A run whose app ran another version stands for nothing: the row fails and says why.
  const trouble = [a?.trouble, b?.trouble].filter((t): t is string => t !== undefined)
  if (trouble.length) {
    rows.push({ ...row, reported: trouble, pass: false })
    return undefined
  }
  if (!a || !b) {
    const which = !a ? va : vb
    rows.push(
      missing(
        row.version,
        row.says,
        platform === 'web'
          ? `${web(String(which))}${viewport ? ` --viewport ${viewport}` : ''}`
          : phone(platform, which, flow),
      ),
    )
    return undefined
  }
  return diff(a.id, b.id, flow)
}

const itemsOf = (flows: FlowDiff[], profile: string) =>
  flows.filter((f) => f.profile === profile).flatMap((f) => f.items)
const find = (items: Item[], screen: string) => items.find((i) => i.screen === screen)
const said = (i: Item | undefined) =>
  i ? `${i.kind}${i.sentences?.length ? `: ${i.sentences.join('; ')}` : ''}` : 'not in the diff'

// 1: the baselines.
{
  const says = 'every screen and flow, first captures'
  const reported: string[] = []
  let pass: boolean | 'no runs' = true
  for (const [platform, flow] of [
    ['web', 'register-for-me'],
    ['ios', 'case-happy-path'],
    ['android', 'case-happy-path'],
  ] as const) {
    const found = await runOf(1, platform, flow)
    const run = found ? (await allRuns()).find((r) => r.id === found.id) : undefined
    reported.push(
      `${platform}: ${run ? `run ${run.id}, ${run.result}, ${run.flows.length} flows` : 'no run'}${found?.trouble ? `; ${found.trouble}` : ''}`,
    )
    if (found?.trouble) pass = false
    else if (!run && pass === true) pass = 'no runs'
    else if (run && run.result !== 'ok') pass = false
  }
  rows.push({ version: 1, says, reported, pass })
}

// 2: Android fails at the "Needs info" wait; iOS and web pass.
{
  const row = {
    version: 2,
    says: 'case-happy-path fails on Android at the "Needs info" step; iOS and web pass',
  }
  const android = await pair(row, 'android', 'case-happy-path', 1, 2)
  const ios = android && (await pair(row, 'ios', 'case-happy-path', 1, 2))
  const webRun = ios && (await pair(row, 'web', 'case-happy-path', 1, 2))
  if (android && ios && webRun) {
    const b = (f: FlowDiff[]) => f[0]?.b
    const fa = b(android)?.failedStep
    // The failure must be the empty list itself, not a timeout or a tap that missed.
    const pass =
      b(android)?.result === 'failed' &&
      fa?.screen === 'mobile/my-requests' &&
      /request-status-|Needs info|request-row-/.test(fa.error) &&
      b(ios)?.result === 'ok' &&
      b(webRun)?.result === 'ok'
    rows.push({
      ...row,
      reported: [
        `android: ${b(android)?.result}${fa ? ` at step ${fa.index} ${fa.screen ?? ''}: ${fa.error}` : ''}`,
        `ios: ${b(ios)?.result}`,
        `web: ${b(webRun)?.result}`,
      ],
      pass,
    })
  }
}

// 3: "Send" → "Send request", blue → green, on new-review.
{
  const row = { version: 3, says: 'text change and color change on new-review' }
  const flows = await pair(row, 'web', 'new-request', 2, 3)
  if (flows) {
    const i = find(itemsOf(flows, 'web-390'), 'mobile/new-review')
    const text = i?.tree?.some(
      (c) => c.kind === 'text' && c.from === 'Send' && c.to === 'Send request',
    )
    const color =
      i?.sentences?.some(
        (s) => s.startsWith('looks different') && /review-send|"Send request"/.test(s),
      ) ?? false
    rows.push({ ...row, reported: [`new-review: ${said(i)}`], pass: Boolean(text && color) })
  }
}

// 4: the photos line moved, the "Urgent" switch added, the masked chat time counts for nothing.
{
  const row = {
    version: 4,
    says: 'photos line moved and "Urgent" switch added; masked chat time gives no region',
  }
  const flows = await pair(row, 'web', 'new-request', 3, 4)
  const chat45 = flows && (await pair(row, 'web', 'case-happy-path', 4, 5))
  if (flows && chat45) {
    const items = itemsOf(flows, 'web-390')
    const review = find(items, 'mobile/new-review')
    const details = find(items, 'mobile/new-details')
    const moved =
      (review?.moved?.length ?? 0) > 0 ||
      (review?.tree?.some((c) => c.kind === 'moved' && c.id === 'review-photos') ?? false)
    const urgent =
      details?.tree?.some((c) => c.kind === 'added' && c.id === 'details-urgent') ?? false
    const chats = itemsOf(chat45, 'web-390').filter((i) => i.screen === 'mobile/chat')
    const masked = chats.every((c) => (c.a?.masks.length ?? 0) > 0 && (c.b?.masks.length ?? 0) > 0)
    const touching = chats.filter((c) =>
      [...(c.changed ?? []), ...(c.moved ?? []).flatMap((m) => [m.from, m.to])].some((r) =>
        [...(c.a?.masks ?? []), ...(c.b?.masks ?? [])].some((m) => inter(r, m) > 0),
      ),
    )
    // Masked pixels never differ, so the regions alone cannot catch the time: the tree must
    // not report it either.
    const timeSaid = chats.filter(
      (c) =>
        (c.tree?.some((t) => t.id === 'chat-updated') ?? false) ||
        (c.sentences?.some((s) => s.includes('Updated')) ?? false),
    )
    rows.push({
      ...row,
      reported: [
        `new-review: ${said(review)}`,
        `new-details: ${said(details)}`,
        `chat v4 → v5: ${chats.map((c) => c.kind).join(', ') || 'not in the diff'}; ${masked ? 'masked' : 'NOT masked'}; ${touching.length} with a region on the mask; ${timeSaid.length} that report the time`,
      ],
      pass:
        moved &&
        urgent &&
        chats.length > 0 &&
        masked &&
        touching.length === 0 &&
        timeSaid.length === 0,
    })
  }
}

// 5: intro-1..3 → intro (possible merge); your-details → about-you (renamed).
{
  const row = { version: 5, says: 'possible merge 3 → 1; rename by similarity' }
  const flows = await pair(row, 'web', 'register-for-me', 4, 5)
  if (flows) {
    const items = itemsOf(flows, 'web-390')
    const merge = items.find((i) => i.kind === 'possible-merge')
    const rename = items.find((i) => i.kind === 'renamed')
    const pass =
      JSON.stringify(merge?.from) ===
        JSON.stringify(['mobile/intro-1', 'mobile/intro-2', 'mobile/intro-3']) &&
      merge?.to === 'mobile/intro' &&
      rename?.from === 'mobile/your-details' &&
      rename?.to === 'mobile/about-you'
    const show = (i: Item | undefined) =>
      i ? `${i.kind} ${[i.from].flat().join(', ')} → ${[i.to].flat().join(', ')}` : 'none'
    rows.push({ ...row, reported: [show(merge), show(rename)], pass })
  }
}

// 6: tutorial gone; not-approved-why added; bo-reject asks for a category.
{
  const row = { version: 6, says: 'screen gone; new screen on a branch; site change' }
  const reg = await pair(row, 'web', 'register-for-me', 5, 6)
  const rej = reg && (await pair(row, 'web', 'case-not-approved', 5, 6))
  if (reg && rej) {
    const gone = itemsOf(reg, 'web-390').find(
      (i) => i.kind === 'removed' && i.screen === 'mobile/tutorial',
    )
    const added = itemsOf(rej, 'web-390').find(
      (i) => i.kind === 'added' && i.screen === 'mobile/not-approved-why',
    )
    const modal = find(itemsOf(rej, 'site-1440'), 'backoffice/requests/:id?modal=reject')
    const category =
      modal?.tree?.some((c) => c.kind === 'added' && c.id === 'reject-category') ?? false
    // What the new field pushed down reads as one shift, not one move per element.
    const shifted =
      (modal?.sentences?.some((s) => /elements shifted down \d+ together$/.test(s)) ?? false) &&
      !(modal?.sentences?.some((s) => /^moved /i.test(s)) ?? false)
    rows.push({
      ...row,
      reported: [
        `tutorial: ${gone ? 'removed' : 'not reported as removed'}`,
        `not-approved-why: ${added ? 'added' : 'not reported as added'}`,
        `bo-reject: ${said(modal)}`,
      ],
      pass: Boolean(gone && added && category && shifted),
    })
  }
}

// 7: contact → phone + email (possible split); Android fails at location-continue.
{
  const row = { version: 7, says: 'possible split 1 → 2; Android-only regression' }
  const reg = await pair(row, 'web', 'register-for-me', 6, 7)
  const android = reg && (await pair(row, 'android', 'case-happy-path', 1, 7))
  // "Android-only": the same flow at the same version passes on web.
  const webCase = android && (await pair(row, 'web', 'case-happy-path', 6, 7))
  if (reg && android && webCase) {
    const split = itemsOf(reg, 'web-390').find((i) => i.kind === 'possible-split')
    const fail = android[0]?.b?.failedStep
    const pass =
      split?.from === 'mobile/contact' &&
      JSON.stringify(split.to) === JSON.stringify(['mobile/phone', 'mobile/email']) &&
      android[0]?.b?.result === 'failed' &&
      fail?.screen === 'mobile/appointment' &&
      webCase[0]?.b?.result === 'ok'
    rows.push({
      ...row,
      reported: [
        split ? `possible-split ${split.from} → ${[split.to].flat().join(', ')}` : 'no split',
        `android: ${android[0]?.b?.result}${fail ? ` at step ${fail.index} ${fail.screen ?? ''}: ${fail.error}` : ''}`,
        `web case-happy-path v7: ${webCase[0]?.b?.result}`,
      ],
      pass,
    })
  }
}

// 8: two panes on wide web only; large text cut on iOS.
{
  const row = {
    version: 8,
    says: 'web-only change at a second web profile; accessibility regression on iOS',
  }
  const wide = await pair(row, 'web', 'login', 7, 8, '1280x800')
  const narrow = wide && (await pair(row, 'web', 'login', 7, 8))
  const ios = narrow && (await pair(row, 'ios', 'large-text', 7, 8))
  if (wide && narrow && ios) {
    const w = find(itemsOf(wide, 'web-1280'), 'mobile/home')
    const n = find(itemsOf(narrow, 'web-390'), 'mobile/home')
    const iosProfile = ios[0]?.profile ?? ''
    const r = find(itemsOf(ios, iosProfile), 'mobile/request')
    rows.push({
      ...row,
      reported: [`home at 1280: ${said(w)}`, `home at 390: ${said(n)}`, `ios request: ${said(r)}`],
      pass:
        w?.kind === 'changed' &&
        n?.kind === 'same' &&
        r?.kind === 'changed' &&
        (r.sentences?.some((s) => s.includes('Request #')) ?? false),
    })
  }
}

// Every row must be there: a row that is missing is a failure, not a pass.
for (let v = 1; v <= 8; v++)
  if (!rows.some((r) => r.version === v))
    rows.push({
      version: v,
      says: '(row missing)',
      reported: ['the check made no row'],
      pass: false,
    })

rows.sort((a, b) => a.version - b.version)
console.log('| Version | The row says | Trazo reported | Pass |')
console.log('|---|---|---|---|')
for (const r of rows)
  console.log(
    `| ${r.version} | ${r.says} | ${r.reported.join('<br>').replaceAll('|', '\\|')} | ${r.pass === 'no runs' ? 'no runs' : r.pass ? 'yes' : 'no'} |`,
  )
// A failed row wins over a row with no runs.
process.exitCode = rows.some((r) => r.pass === false)
  ? 1
  : rows.some((r) => r.pass === 'no runs')
    ? 2
    : 0
