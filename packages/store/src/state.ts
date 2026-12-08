// Whether a run without a result is still running or was cut off. A run writes its result when it
// ends, also on Ctrl-C and SIGTERM. A kill -9, a crash or a power-off leaves no result, so the run
// keeps the pid of its process: when that process is gone, the run was interrupted. Runs happen on
// one machine (spec 2), so the pid is looked up on this one.

import { spawnSync } from 'node:child_process'

export type RunState = 'ok' | 'failed' | 'interrupted' | 'running'

export interface RunLiveness {
  result: string | null
  pid: number | null
  started: string
}

/** Seconds a process start may come after the run's start (ps rounds to the second). */
const SLACK_S = 5

/**
 * Is `pid` a live process that started no later than `started`? A pid reused by a process that
 * started after the run is not the run's.
 */
export function processAlive(pid: number, started: string): boolean {
  try {
    process.kill(pid, 0)
  } catch (e) {
    // EPERM: the process exists but belongs to someone else.
    if ((e as NodeJS.ErrnoException).code !== 'EPERM') return false
  }
  if (pid === process.pid) return true
  const ps = spawnSync('ps', ['-o', 'etime=', '-p', String(pid)], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
  })
  const elapsed = parseEtime(ps.stdout ?? '')
  if (ps.status !== 0 || elapsed === undefined) return true // cannot tell: kill said it is there
  const processStart = Date.now() - elapsed * 1000
  return processStart <= Date.parse(started) + SLACK_S * 1000
}

/** `ps -o etime` as seconds: `[[dd-]hh:]mm:ss`. */
export function parseEtime(text: string): number | undefined {
  const m = /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s*$/.exec(text)
  if (!m) return undefined
  const [, d, h, min, s] = m
  return ((Number(d ?? 0) * 24 + Number(h ?? 0)) * 60 + Number(min)) * 60 + Number(s)
}

/**
 * A run's state for every reader. A run with no result is running only while its process lives;
 * a run stored before the pid was recorded has no process to find, so it reads interrupted.
 */
export function runState(
  r: RunLiveness,
  alive: (pid: number, started: string) => boolean = processAlive,
): RunState {
  if (r.result === 'ok' || r.result === 'failed' || r.result === 'interrupted') return r.result
  if (r.pid === null || r.pid === undefined) return 'interrupted'
  return alive(r.pid, r.started) ? 'running' : 'interrupted'
}

/** A flow run's state: no result means it was cut off, or is the one running now. */
export function flowRunState(result: string | null, run: RunState): RunState {
  if (result === 'ok' || result === 'failed' || result === 'interrupted') return result
  return run === 'running' ? 'running' : 'interrupted'
}
