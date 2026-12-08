// The store: one SQLite file and the objects folder, on the machine that runs the flows.

import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { objectPath, putObject } from './objects.ts'

export { objectPath } from './objects.ts'

const schema = readFileSync(new URL('schema.sql', import.meta.url), 'utf8')

export interface RunRow {
  id: string
  started: string
  finished: string | null
  machine: string
  platform: string
  result: string | null
}

export interface StepInput {
  flow: string
  index: number
  target: string
  platform: string
  profile?: string
  screen?: string
  image?: string
  tree?: string
  url?: string
  result: 'ok' | 'failed' | 'not-run'
  ms: number
  error?: string
}

export interface StepRow {
  flowRun: number
  run: string
  runFlow: string // the flow that was run
  flow: string // the flow whose file holds the step
  index: number
  target: string
  platform: string
  profile: string | null
  screen: string | null
  image: string | null
  tree: string | null
  url: string | null
  result: string
  ms: number
  error: string | null
}

export class Store {
  dir: string
  private db: DatabaseSync

  constructor(dir: string) {
    this.dir = dir
    mkdirSync(dir, { recursive: true })
    this.db = new DatabaseSync(join(dir, 'store.sqlite'))
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    this.db.exec(schema)
  }

  put(bytes: Uint8Array, ext: string): string {
    return putObject(this.dir, bytes, ext)
  }

  path(hash: string, ext: string): string {
    return objectPath(this.dir, hash, ext)
  }

  createRun(run: { id: string; started: string; machine: string; platform: string }): void {
    this.db
      .prepare('INSERT INTO runs (id, started, machine, platform) VALUES (?, ?, ?, ?)')
      .run(run.id, run.started, run.machine, run.platform)
  }

  addCommit(
    runId: string,
    c: { repo: string; commit: string; branch: string; dirty: boolean },
  ): void {
    this.db
      .prepare(
        'INSERT INTO run_commits (run, repo, commit_id, branch, dirty) VALUES (?, ?, ?, ?, ?)',
      )
      .run(runId, c.repo, c.commit, c.branch, c.dirty ? 1 : 0)
  }

  addFlowRun(runId: string, flow: { name: string; hash: string }): number {
    const r = this.db
      .prepare('INSERT INTO flow_runs (run, flow, flow_hash) VALUES (?, ?, ?)')
      .run(runId, flow.name, flow.hash)
    return Number(r.lastInsertRowid)
  }

  addStep(flowRunId: number, s: StepInput): void {
    this.db
      .prepare(
        `INSERT INTO steps (flow_run, idx, flow, target, platform, profile, screen, image, tree, url, result, ms, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        flowRunId,
        s.index,
        s.flow,
        s.target,
        s.platform,
        s.profile ?? null,
        s.screen ?? null,
        s.image ?? null,
        s.tree ?? null,
        s.url ?? null,
        s.result,
        s.ms,
        s.error ?? null,
      )
    // A capture without a screen (an `only:` step, a backend step) is kept, but is no screen.
    if (s.result !== 'ok' || s.screen === undefined || s.profile === undefined) return
    const run = this.db.prepare('SELECT run FROM flow_runs WHERE id = ?').get(flowRunId) as
      { run: string } | undefined
    if (!run) return
    this.db
      .prepare(
        `INSERT INTO screens (target, name, profile, first_run, last_run) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (target, name, profile) DO UPDATE SET last_run = excluded.last_run`,
      )
      .run(s.target, s.screen, s.profile, run.run, run.run)
  }

  finishFlowRun(flowRunId: number, result: 'ok' | 'failed'): void {
    this.db.prepare('UPDATE flow_runs SET result = ? WHERE id = ?').run(result, flowRunId)
  }

  finishRun(runId: string, result: 'ok' | 'failed', finished: string): void {
    this.db
      .prepare('UPDATE runs SET result = ?, finished = ? WHERE id = ?')
      .run(result, finished, runId)
  }

  /** Every run, newest first. */
  runs(): RunRow[] {
    return this.db
      .prepare(
        'SELECT id, started, finished, machine, platform, result FROM runs ORDER BY started DESC',
      )
      .all() as unknown as RunRow[]
  }

  /** The steps of one run, in the order they ran. */
  steps(runId: string): StepRow[] {
    return this.db
      .prepare(
        `SELECT s.flow_run AS flowRun, f.run AS run, f.flow AS runFlow, s.flow AS flow, s.idx AS "index",
                s.target, s.platform, s.profile, s.screen, s.image, s.tree, s.url, s.result, s.ms, s.error
         FROM steps s JOIN flow_runs f ON f.id = s.flow_run
         WHERE f.run = ? ORDER BY f.id, s.idx`,
      )
      .all(runId) as unknown as StepRow[]
  }

  /** The screens table, for checks and later blocks. */
  screens(): {
    target: string
    name: string
    profile: string
    firstRun: string
    lastRun: string
  }[] {
    return this.db
      .prepare(
        'SELECT target, name, profile, first_run AS firstRun, last_run AS lastRun FROM screens ORDER BY target, name, profile',
      )
      .all() as unknown as {
      target: string
      name: string
      profile: string
      firstRun: string
      lastRun: string
    }[]
  }

  close(): void {
    this.db.close()
  }
}

export function openStore(dir: string): Store {
  return new Store(dir)
}
