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
const store = join(sample, '.trazo') // `store:` in flows.config.yaml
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

/** Every flow name in a flows folder, in file order. */
function flowNames(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.flow.yaml'))
    .sort()
    .map((f) => /^name:\s*(\S+)/m.exec(readFileSync(join(dir, f), 'utf8'))?.[1] ?? '')
    .filter(Boolean)
}

async function setVersionIfUp(version: number): Promise<void> {
  try {
    const up = await fetch(`${API}/health`)
    if (!up.ok) return
  } catch {
    return // not running: `trazo run` starts it with SAMPLE_VERSION
  }
  const r = await fetch(`${API}/test/version`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ version }),
  })
  if (r.status !== 204) throw new Error(`The API did not take version ${version} (${r.status}).`)
}

function trazo(args: string[], env: NodeJS.ProcessEnv): Promise<{ runId?: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(repo, 'packages/cli/src/main.ts'), ...args], {
      env,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let runId: string | undefined
    let rest = ''
    child.stdout.on('data', (chunk: Buffer) => {
      process.stdout.write(chunk)
      rest += chunk.toString('utf8')
      const lines = rest.split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) runId ??= /^Run (\S+): /.exec(line)?.[1]
    })
    child.on('error', reject)
    child.on('close', (code) => resolve({ ...(runId ? { runId } : {}), code: code ?? 1 }))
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
    const flows = values.flow?.length ? values.flow : flowNames(dir)
    await setVersionIfUp(version)
    console.log(
      `— version ${version} on ${platform}${values.viewport ? ` at ${values.viewport}` : ''}`,
    )
    const args = ['run', ...flows, '--platform', platform, '--flows', dir, '--config', config]
    if (values.device) args.push('--device', values.device)
    if (values.viewport) args.push('--viewport', values.viewport)
    const { runId, code } = await trazo(args, { ...process.env, SAMPLE_VERSION: String(version) })
    if (code === 2 || !runId) {
      console.error(`Version ${version}: trazo run stopped before running (exit ${code}).`)
      return 2
    }
    // 130 and 143: Ctrl-C or SIGTERM. The store marks that run interrupted; it is not recorded.
    if (code === 130 || code === 143) {
      console.error(`Version ${version}: run ${runId} was interrupted; it is not recorded.`)
      return code
    }
    const entry: HistoryRun = {
      version,
      platform,
      ...(values.viewport ? { viewport: values.viewport } : {}),
      ...(values.device ? { device: values.device } : {}),
      flows,
      runId,
      result: code === 0 ? 'ok' : 'failed',
      at: new Date().toISOString(),
    }
    writeFileSync(
      join(store, 'history.json'),
      `${JSON.stringify([...readHistory(), entry], null, 2)}\n`,
    )
    if (code !== 0) failed = true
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
