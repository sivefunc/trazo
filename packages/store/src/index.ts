// The store: one SQLite file and the objects folder, on the machine that runs the flows.

import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dropPng, imagePath, keepImage, putImage } from './images.ts'
import { objectPath, putObject } from './objects.ts'
import { flowRunState, type RunState, runState } from './state.ts'

export { imagePath, keepImage, putImage } from './images.ts'
export { objectPath } from './objects.ts'
export { flowRunState, processAlive, type RunState, runState } from './state.ts'

const schema = readFileSync(new URL('schema.sql', import.meta.url), 'utf8')

/**
 * How long a write or read waits for another process's write lock (a run writing its steps while
 * the viewer accepts, or `trazo label` runs). node:sqlite waits 0 ms by default.
 */
export const BUSY_MS = 5000

/** Columns added after a store may have been created; added when missing. */
const added: [table: string, column: string, type: string][] = [
  ['steps', 'masks', 'TEXT'],
  ['steps', 'replaces', 'TEXT'],
  ['runs', 'pid', 'INTEGER'],
  ['accepted', 'run', 'TEXT'],
  ['steps', 'status', 'TEXT'], // NULL in rows from before: those captures read `ok`
  ['accepted', 'landmarks', 'TEXT'], // NULL in rows from before: they give no landmarks
  ['runs', 'speed', 'TEXT'], // NULL in runs from before speed profiles
  ['steps', 'captured', 'INTEGER'], // NULL in rows from before `capture: false`: they were captured
  ['steps', 'note', 'TEXT'], // the step's `note:`; NULL in rows from before it and in steps without one
]

export type Rect = [x: number, y: number, w: number, h: number]

/** `result` is never empty: a run with none is `running` while its process lives, else `interrupted`. */
export interface RunRow {
  id: string
  started: string
  finished: string | null
  machine: string
  platform: string
  result: RunState
  pid: number | null
  speed: string | null // the speed profile; null in runs from before profiles
}

const RUN_COLUMNS = 'id, started, finished, machine, platform, result, pid, speed'

type RawRun = Omit<RunRow, 'result'> & { result: string | null }

function parseRun(r: RawRun): RunRow {
  return { ...r, result: runState(r) }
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
  masks?: Rect[] // image pixels
  replaces?: string[]
  status?: string // what the capture shows; left out (or `ok`) is stored as NULL
  captured?: false // the step says `capture: false`: no image or tree, on purpose
  note?: string // the step's `note:`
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
  masks: Rect[] // [] when the step has none
  replaces: string[]
  status: string // `ok`, `empty-state`, `loading`, `error`, `auth-wall` or `not-found`
  captured: boolean // false: the step says `capture: false`, so it has no image or tree on purpose
  note: string | null
}

/** A step with its run's start time, as `captures` returns it. */
export interface CaptureRow extends StepRow {
  started: string
}

export interface CommitRow {
  repo: string
  commit: string
  branch: string
  dirty: boolean
}

export interface AcceptedRow {
  target: string
  screen: string
  profile: string
  image: string
  tree: string | null
  acceptedBy: string
  at: string
  note: string | null
  /** The run whose capture was accepted; null in rows written before it was kept. */
  run?: string | null
  /**
   * The arrival check's landmarks, taken from the capture when a person accepted it, so no agent
   * changes them; null or absent in rows from before.
   */
  landmarks?: Selector[] | null
}

/** A landmark as the flow format writes it: visible text, or `{ id }`. */
export type Selector =
  string | { id: string; text?: string } | { text: string } | { contains: string }

export interface LabelRow {
  target: string
  screen: string
  profile: string
  runA: string
  runB: string
  verdict: 'intended' | 'bug'
  reason: string
  labeledBy: string
  at: string
}

const STEP_COLUMNS = `s.flow_run AS flowRun, f.run AS run, f.flow AS runFlow, s.flow AS flow, s.idx AS "index",
  s.target, s.platform, s.profile, s.screen, s.image, s.tree, s.url, s.result, s.ms, s.error,
  s.masks, s.replaces, s.status, s.captured, s.note`

type RawStep = Omit<StepRow, 'masks' | 'replaces' | 'status' | 'captured'> & {
  masks: string | null
  replaces: string | null
  status: string | null
  captured: number | null
}

function parseStep<T extends RawStep>(
  r: T,
): Omit<T, 'masks' | 'replaces' | 'status' | 'captured'> & StepRow {
  return {
    ...r,
    captured: r.captured !== 0,
    masks: r.masks ? (JSON.parse(r.masks) as Rect[]) : [],
    replaces: r.replaces ? (JSON.parse(r.replaces) as string[]) : [],
    status: r.status ?? 'ok',
  }
}

export class Store {
  dir: string
  private db: DatabaseSync

  constructor(dir: string) {
    this.dir = dir
    mkdirSync(dir, { recursive: true })
    this.db = new DatabaseSync(join(dir, 'store.sqlite'), { timeout: BUSY_MS })
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    this.db.exec(schema)
    for (const [table, column, type] of added) {
      const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
      if (cols.some((c) => c.name === column)) continue
      try {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
      } catch (e) {
        // Another process opening the same old store added it between the check and here.
        if (!(e instanceof Error && e.message.includes('duplicate column name'))) throw e
      }
    }
  }

  put(bytes: Uint8Array, ext: string): string {
    return putObject(this.dir, bytes, ext)
  }

  /** Keeps an image (a PNG) as lossless WebP; returns its name, the PNG's SHA-256. */
  putImage(png: Uint8Array): Promise<string> {
    return putImage(this.dir, png)
  }

  /** WebP encodes still to write, one after another (`keepImage`). */
  private encoding: Promise<void> = Promise.resolve()

  /**
   * Keeps a screenshot as its PNG at once and as WebP in the background; returns its name. A run
   * calls `flushImages` before it ends, so its images are WebP when it is over.
   */
  keepImage(png: Uint8Array): string {
    const { hash, done } = keepImage(this.dir, png)
    if (done)
      this.encoding = this.encoding.then(async () => {
        if (await done()) this.encoded.push(hash)
      })
    return hash
  }

  /** Images `keepImage` wrote as WebP whose PNG is still there. */
  private encoded: string[] = []

  /** Waits for every WebP `keepImage` left to write, then removes their PNGs. */
  async flushImages(): Promise<void> {
    await this.encoding
    for (const hash of this.encoded.splice(0)) dropPng(this.dir, hash)
  }

  path(hash: string, ext: string): string {
    return objectPath(this.dir, hash, ext)
  }

  /** A screenshot's or highlight image's file: WebP, or PNG from before. */
  imagePath(hash: string): string {
    return imagePath(this.dir, hash)
  }

  /** `pid`: the process that runs it (the runner passes its own), so readers can tell it died. */
  createRun(run: {
    id: string
    started: string
    machine: string
    platform: string
    pid?: number
    speed?: string // the speed profile's name
  }): void {
    this.db
      .prepare(
        'INSERT INTO runs (id, started, machine, platform, pid, speed) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(run.id, run.started, run.machine, run.platform, run.pid ?? null, run.speed ?? null)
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
        `INSERT INTO steps (flow_run, idx, flow, target, platform, profile, screen, image, tree, url, result, ms, error, masks, replaces, status, captured, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        s.masks?.length ? JSON.stringify(s.masks) : null,
        s.replaces?.length ? JSON.stringify(s.replaces) : null,
        s.status && s.status !== 'ok' ? s.status : null,
        s.captured === false ? 0 : null,
        s.note ?? null,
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

  finishFlowRun(flowRunId: number, result: 'ok' | 'failed' | 'interrupted'): void {
    this.db.prepare('UPDATE flow_runs SET result = ? WHERE id = ?').run(result, flowRunId)
  }

  finishRun(runId: string, result: 'ok' | 'failed' | 'interrupted', finished: string): void {
    this.db
      .prepare('UPDATE runs SET result = ?, finished = ? WHERE id = ?')
      .run(result, finished, runId)
  }

  /** Every run, newest first. */
  runs(): RunRow[] {
    return (
      this.db
        .prepare(`SELECT ${RUN_COLUMNS} FROM runs ORDER BY started DESC`)
        .all() as unknown as RawRun[]
    ).map(parseRun)
  }

  /** One run, or undefined. */
  run(id: string): RunRow | undefined {
    const r = this.db.prepare(`SELECT ${RUN_COLUMNS} FROM runs WHERE id = ?`).get(id) as
      RawRun | undefined
    return r && parseRun(r)
  }

  /** The commits recorded with a run, by repo name. */
  commits(runId: string): CommitRow[] {
    const rows = this.db
      .prepare(
        'SELECT repo, commit_id AS "commit", branch, dirty FROM run_commits WHERE run = ? ORDER BY repo',
      )
      .all(runId) as unknown as (Omit<CommitRow, 'dirty'> & { dirty: number })[]
    return rows.map((r) => ({ ...r, dirty: r.dirty === 1 }))
  }

  /** The flows of a run, in the order they ran. A flow cut off with its run reads `interrupted`. */
  flowRuns(runId: string): { id: number; flow: string; result: RunState }[] {
    const run = this.run(runId)?.result ?? 'interrupted'
    const rows = this.db
      .prepare('SELECT id, flow, result FROM flow_runs WHERE run = ? ORDER BY id')
      .all(runId) as unknown as { id: number; flow: string; result: string | null }[]
    return rows.map((f) => ({ ...f, result: flowRunState(f.result, run) }))
  }

  /** The steps of one run, in the order they ran. */
  steps(runId: string): StepRow[] {
    const rows = this.db
      .prepare(
        `SELECT ${STEP_COLUMNS} FROM steps s JOIN flow_runs f ON f.id = s.flow_run
         WHERE f.run = ? ORDER BY f.id, s.idx`,
      )
      .all(runId) as unknown as RawStep[]
    return rows.map(parseStep)
  }

  /**
   * Every step that named this screen and took a screenshot, oldest run first, passed or not.
   * `profile` narrows it to one device profile.
   */
  captures(target: string, screen: string, profile?: string): CaptureRow[] {
    const rows = this.db
      .prepare(
        `SELECT ${STEP_COLUMNS}, r.started AS started
         FROM steps s JOIN flow_runs f ON f.id = s.flow_run JOIN runs r ON r.id = f.run
         WHERE s.target = ? AND s.screen = ? AND s.image IS NOT NULL AND (? IS NULL OR s.profile = ?)
         ORDER BY r.started, f.id, s.idx`,
      )
      .all(target, screen, profile ?? null, profile ?? null) as unknown as (RawStep & {
      started: string
    })[]
    return rows.map(parseStep)
  }

  /** The screen's latest accepted capture, or undefined. Written by the viewer. */
  accepted(target: string, screen: string, profile: string): AcceptedRow | undefined {
    const row = this.db
      .prepare(
        `SELECT target, screen, profile, image, tree, accepted_by AS acceptedBy, at, note, run,
                landmarks
         FROM accepted WHERE target = ? AND screen = ? AND profile = ?
         ORDER BY at DESC, rowid DESC LIMIT 1`,
      )
      .get(target, screen, profile) as
      (Omit<AcceptedRow, 'landmarks'> & { landmarks: string | null }) | undefined
    if (!row) return undefined
    return { ...row, landmarks: row.landmarks ? (JSON.parse(row.landmarks) as Selector[]) : null }
  }

  /** Accept a capture as the screen's expected look. Only the viewer's `serve` calls this. */
  accept(a: AcceptedRow): void {
    this.acceptAll([a])
  }

  /**
   * Accepts every row, or none: one transaction, so a possible split is never half accepted. A
   * row whose image and run already are its screen's accepted capture is skipped, so accepting
   * again after an earlier partial write completes it instead of doubling a row; when that row
   * has no landmarks (accepted before they were kept), it gets this row's, in place.
   */
  acceptAll(rows: AcceptedRow[]): void {
    this.transaction(() => {
      const insert = this.db.prepare(
        `INSERT INTO accepted (target, screen, profile, image, tree, accepted_by, at, note, run, landmarks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      const fill = this.db.prepare(
        `UPDATE accepted SET landmarks = ?
         WHERE landmarks IS NULL AND rowid = (
           SELECT rowid FROM accepted WHERE target = ? AND screen = ? AND profile = ?
           ORDER BY at DESC, rowid DESC LIMIT 1)`,
      )
      for (const a of rows) {
        const now = this.accepted(a.target, a.screen, a.profile)
        if (now?.image === a.image && (now.run ?? null) === (a.run ?? null)) {
          if (!now.landmarks && a.landmarks?.length)
            fill.run(JSON.stringify(a.landmarks), a.target, a.screen, a.profile)
          continue
        }
        insert.run(
          a.target,
          a.screen,
          a.profile,
          a.image,
          a.tree,
          a.acceptedBy,
          a.at,
          a.note,
          a.run ?? null,
          a.landmarks?.length ? JSON.stringify(a.landmarks) : null,
        )
      }
    })
  }

  /** Runs `f` in one transaction: all of its writes, or none when it throws. */
  private transaction<T>(f: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const out = f()
      this.db.exec('COMMIT')
      return out
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  /**
   * Undoes the newest acceptance of one of these images (a person's "undo" in the viewer): the
   * screen's accepted capture goes back to the one before. Returns how many rows went (0 or 1).
   */
  unaccept(
    target: string,
    screen: string,
    profile: string,
    images: string[],
    run?: string,
  ): number {
    if (images.length === 0) return 0
    const marks = images.map(() => '?').join(', ')
    // With a run, only that run's acceptance, or a row from before runs were kept, goes.
    const r = this.db
      .prepare(
        `DELETE FROM accepted WHERE rowid = (
           SELECT rowid FROM accepted
           WHERE target = ? AND screen = ? AND profile = ? AND image IN (${marks})
             AND (? IS NULL OR run IS NULL OR run = ?)
           ORDER BY run IS NULL, at DESC, rowid DESC LIMIT 1)`,
      )
      .run(target, screen, profile, ...images, run ?? null, run ?? null)
    return Number(r.changes)
  }

  /**
   * Undoes the acceptance of every part in one transaction (a possible split's new screens).
   * Returns how many rows went; a part that was not accepted adds nothing.
   */
  unacceptAll(
    parts: { target: string; screen: string; profile: string; images: string[] }[],
    run?: string,
  ): number {
    return this.transaction(() =>
      parts.reduce((n, p) => n + this.unaccept(p.target, p.screen, p.profile, p.images, run), 0),
    )
  }

  addLabel(l: LabelRow): void {
    this.db
      .prepare(
        `INSERT INTO labels (target, screen, profile, run_a, run_b, verdict, reason, labeled_by, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(l.target, l.screen, l.profile, l.runA, l.runB, l.verdict, l.reason, l.labeledBy, l.at)
  }

  /** Labels of one screen (all profiles unless one is given), oldest first. */
  labels(target: string, screen: string, profile?: string): LabelRow[] {
    return this.db
      .prepare(
        `SELECT target, screen, profile, run_a AS runA, run_b AS runB, verdict, reason,
                labeled_by AS labeledBy, at
         FROM labels WHERE target = ? AND screen = ? AND (? IS NULL OR profile = ?) ORDER BY at`,
      )
      .all(target, screen, profile ?? null, profile ?? null) as unknown as LabelRow[]
  }

  /** An object's bytes by hash: screenshots are `webp` (`png` from before), element trees `json`. */
  read(hash: string): Uint8Array {
    for (const ext of ['webp', 'png', 'json']) {
      const path = objectPath(this.dir, hash, ext)
      if (existsSync(path)) return readFileSync(path)
    }
    throw new Error(`The object ${hash} is not in the store.`)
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
