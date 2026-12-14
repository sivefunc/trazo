#!/usr/bin/env node
// Runs the sample at one or more of its 8 versions, to give Trazo a history (catalog: "Versions of
// the sample"). For each version it builds a flows folder (the sample's flows with history/v2 …
// v<N> laid over them, later versions winning), sets the API's version, and calls `trazo run`
// with `--flows`. Each run's id is added to <store>/history.json, which `check.ts` reads.
//
//   node examples/requests/history/run.ts --platform web [--versions 1-8] [--viewport 1280x800]
//   node examples/requests/history/run.ts --platform android --device emulator-5554 \
//     --versions 2 --flow case-happy-path
//
// The API is started by `trazo run` with SAMPLE_VERSION set; when it is already up, the version
// is set through `POST /api/test/version` instead.
//
// After each run it checks which version the app read: the API logs every `GET /api/version`
// with the client's platform (in server-api.log in the run folder when `trazo run` started the
// API, else at `GET /api/test/version-reads`). A run whose app read another version, or never
// read one, is recorded as failed with the reason, and `check.ts` fails its rows.

import { spawn } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const here = dirname(fileURLToPath(import.meta.url))
const sample = dirname(here)
const repo = dirname(dirname(sample))
const config = join(sample, 'flows.config.yaml')
// `store:` in flows.config.yaml, then the default environment's folder (`local`).
const store = join(sample, '.trazo', 'local')
const API = 'http://127.0.0.1:4010/api'

export interface HistoryRun {
  version: number
  platform: string
  viewport?: string
  device?: string
  flows: string[]
  runId: string
  result: string
  at: string
  /** The versions the app read during the run, in order of first read; absent in older entries. */
  appVersions?: number[]
  /** Why the app's version cannot be trusted; the run counts as failed. */
  versionProblem?: string
}

/** One `GET /api/version` the API answered (api/src/store.ts). */
export interface VersionRead {
  n: number
  version: number
  client: string
}

/** The `version read {…}` lines of an API log. */
export function readsFromLog(text: string): VersionRead[] {
  return text.split('\n').flatMap((line) => {
    const m = /^version read (\{.*\})\s*$/.exec(line)
    return m ? [JSON.parse(m[1] as string) as VersionRead] : []
  })
}

/**
 * Why the run's app version is wrong, or undefined when every read of the run's platform got
 * the version asked for. `appRan`: the run had app steps, so the app must have read one.
 */
export function versionProblem(
  reads: VersionRead[],
  version: number,
  platform: string,
  appRan: boolean,
): string | undefined {
  const own = reads.filter((r) => r.client === platform)
  if (own.length === 0)
    return appRan ? `the ${platform} app never read its version from the API` : undefined
  const other = [...new Set(own.filter((r) => r.version !== version).map((r) => r.version))]
  if (other.length)
    return `the ${platform} app read version ${other.join(', ')}, not ${version} as asked`
  return undefined
}

/**
 * For a check: why a recorded run cannot stand for its version. Entries from before the app's
 * reads were recorded are trusted only at version 1, which the app could not miss (it fell back
 * to 1 and the API served 1).
 */
export function versionTrouble(h: HistoryRun): string | undefined {
  if (h.versionProblem) return `run ${h.runId}: ${h.versionProblem}`
  if (h.appVersions === undefined && h.version !== 1)
    return `run ${h.runId} does not record which version the app read; run version ${h.version} again with run.ts`
  return undefined
}

export function readHistory(): HistoryRun[] {
  const file = join(store, 'history.json')
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as HistoryRun[]) : []
}

/** The sample's flows with every history/v2 … v<version> folder copied over them. */
export function flowsFor(version: number): string {
  const dir = join(store, 'tmp', `flows-v${version}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  cpSync(join(sample, 'flows'), dir, { recursive: true })
  for (let v = 2; v <= version; v++) {
    const overlay = join(here, `v${v}`)
    if (existsSync(overlay)) cpSync(overlay, dir, { recursive: true })
  }
  return dir
}

/**
 * Every flow in a flows folder that runs on the platform on its own, in file order: not a piece of
 * other flows (`needs:`), nor, on the web, one that sets a phone's text size (`fontScale:`).
 */
export function flowNames(dir: string, platform: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.flow.yaml'))
    .sort()
    .map((f) => readFileSync(join(dir, f), 'utf8'))
    .filter((text) => !/^needs:/m.test(text))
    .filter((text) => platform !== 'web' || !/^fontScale:/m.test(text))
    .map((text) => /^name:\s*(\S+)/m.exec(text)?.[1] ?? '')
    .filter(Boolean)
}

async function apiUp(): Promise<boolean> {
  try {
    return (await fetch(`${API}/health`)).ok
  } catch {
    return false // not running: `trazo run` starts it with SAMPLE_VERSION
  }
}

async function setVersion(version: number): Promise<void> {
  const r = await fetch(`${API}/test/version`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ version }),
  })
  if (r.status !== 204) throw new Error(`The API did not take version ${version} (${r.status}).`)
}

async function readsNow(): Promise<VersionRead[]> {
  const r = await fetch(`${API}/test/version-reads`)
  if (!r.ok) throw new Error(`The API did not list its version reads (${r.status}).`)
  return ((await r.json()) as { reads: VersionRead[] }).reads
}

/** The reads made during the run: after `before` on an API that stayed up, else from its log. */
async function readsOfRun(runId: string, before: number | undefined): Promise<VersionRead[]> {
  if (before !== undefined) return (await apiUp()) ? (await readsNow()).slice(before) : []
  const log = join(store, 'runs', runId, 'server-api.log')
  return existsSync(log) ? readsFromLog(readFileSync(log, 'utf8')) : []
}

function trazo(
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<{ runId?: string; code: number; appRan: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(repo, 'packages/cli/src/main.ts'), ...args], {
      env,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let runId: string | undefined
    let appRan = false
    let rest = ''
    child.stdout.on('data', (chunk: Buffer) => {
      process.stdout.write(chunk)
      rest += chunk.toString('utf8')
      const lines = rest.split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        runId ??= /^Run (\S+): /.exec(line)?.[1]
        // A step on the app that ran (passed or failed): the app was opened.
        if (/^[✓✗] \d+ mobile[/ ]/.test(line)) appRan = true
      }
    })
    child.on('error', reject)
    child.on('close', (code) => resolve({ ...(runId ? { runId } : {}), code: code ?? 1, appRan }))
  })
}

function versions(value: string): number[] {
  const m = /^(\d)(?:-(\d))?$/.exec(value)
  const from = Number(m?.[1])
  const to = Number(m?.[2] ?? m?.[1])
  if (!m || from < 1 || to > 8 || from > to) throw new Error('--versions is N or N-M, from 1 to 8.')
  return Array.from({ length: to - from + 1 }, (_, i) => from + i)
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      platform: { type: 'string' },
      device: { type: 'string' },
      versions: { type: 'string', default: '1-8' },
      flow: { type: 'string', multiple: true },
      viewport: { type: 'string' },
    },
  })
  const platform = values.platform
  if (platform !== 'web' && platform !== 'ios' && platform !== 'android')
    throw new Error('Pass --platform web, ios or android.')
  let failed = false
  for (const version of versions(values.versions)) {
    const dir = flowsFor(version)
    const flows = values.flow?.length ? values.flow : flowNames(dir, platform)
    // On an API that is already up, the version is set here and the reads are counted from now.
    const up = await apiUp()
    if (up) await setVersion(version)
    const before = up ? (await readsNow()).length : undefined
    console.log(
      `— version ${version} on ${platform}${values.viewport ? ` at ${values.viewport}` : ''}`,
    )
    const args = ['run', ...flows, '--platform', platform, '--flows', dir, '--config', config]
    if (values.device) args.push('--device', values.device)
    if (values.viewport) args.push('--viewport', values.viewport)
    const { runId, code, appRan } = await trazo(args, {
      ...process.env,
      SAMPLE_VERSION: String(version),
    })
    if (code === 2 || !runId) {
      console.error(`Version ${version}: trazo run stopped before running (exit ${code}).`)
      return 2
    }
    // 130 and 143: Ctrl-C or SIGTERM. The store marks that run interrupted; it is not recorded.
    if (code === 130 || code === 143) {
      console.error(`Version ${version}: run ${runId} was interrupted; it is not recorded.`)
      return code
    }
    const reads = await readsOfRun(runId, before)
    const problem = versionProblem(reads, version, platform, appRan)
    if (problem) console.error(`Version ${version}: ${problem}. The run is recorded as failed.`)
    const appVersions = [
      ...new Set(reads.filter((r) => r.client === platform).map((r) => r.version)),
    ]
    const entry: HistoryRun = {
      version,
      platform,
      ...(values.viewport ? { viewport: values.viewport } : {}),
      ...(values.device ? { device: values.device } : {}),
      flows,
      runId,
      result: code === 0 && !problem ? 'ok' : 'failed',
      at: new Date().toISOString(),
      appVersions,
      ...(problem ? { versionProblem: problem } : {}),
    }
    writeFileSync(
      join(store, 'history.json'),
      `${JSON.stringify([...readHistory(), entry], null, 2)}\n`,
    )
    if (code !== 0 || problem) failed = true
  }
  // Some versions fail on purpose (v2 and v7 on Android): check.ts says whether that was expected.
  return failed ? 1 : 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main()
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e))
    process.exitCode = 2
  }
}
