// The servers a run needs (`servers:` in the config). Each is started only when its `ready` URL
// does not answer, and only the ones started here are stopped at the end, also on failure and on
// Ctrl-C (the whole process group, since commands are shell lines).

import { type ChildProcess, spawn } from 'node:child_process'
import { openSync } from 'node:fs'
import { join } from 'node:path'
import type { ServerConfig } from '@trazo/format'

export interface Servers {
  stop(): Promise<void>
}

/** Any HTTP answer below 500 counts: the server is up. */
export async function answers(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) })
    await res.body?.cancel()
    return res.status < 500
  } catch {
    return false
  }
}

export async function startServers(
  servers: ServerConfig[],
  dir: string,
  logDir: string,
  log: (line: string) => void,
): Promise<Servers> {
  const started: { name: string; child: ChildProcess }[] = []
  const stopAll = async () => {
    // Signal every group first (stopGroup sends SIGTERM before its first await), then wait: a
    // Ctrl-C that ends the process early must not leave a later server running.
    await Promise.all(
      started
        .splice(0)
        .reverse()
        .map((s) => stopGroup(s.child)),
    )
  }
  const onSignal = () => {
    void stopAll().finally(() => process.exit(130))
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)
  const servers_: Servers = {
    async stop() {
      process.off('SIGINT', onSignal)
      process.off('SIGTERM', onSignal)
      await stopAll()
    },
  }

  try {
    for (const server of servers) {
      if (await answers(server.ready)) {
        log(`server ${server.name}: already up at ${server.ready}`)
        continue
      }
      const out = openSync(join(logDir, `server-${server.name}.log`), 'a')
      const child = spawn('sh', ['-c', server.command], {
        cwd: dir,
        detached: true, // its own process group, so its children stop with it
        stdio: ['ignore', out, out],
      })
      started.push({ name: server.name, child })
      log(`server ${server.name}: started (pid ${child.pid}), waiting for ${server.ready}`)
      const timeout = server.timeout ?? 60_000
      const until = Date.now() + timeout
      let exited = false
      child.once('exit', () => {
        exited = true
      })
      while (!(await answers(server.ready))) {
        if (exited)
          throw new Error(
            `The server \`${server.name}\` exited before ${server.ready} answered; see server-${server.name}.log in the run folder.`,
          )
        if (Date.now() > until)
          throw new Error(
            `The server \`${server.name}\` did not answer ${server.ready} within ${timeout / 1000} s.`,
          )
        await new Promise((r) => setTimeout(r, 500))
      }
      log(`server ${server.name}: up`)
    }
  } catch (e) {
    await servers_.stop()
    throw e
  }
  return servers_
}

async function stopGroup(child: ChildProcess): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null) return
  const pid = child.pid
  const exited = new Promise<void>((r) => child.once('exit', () => r()))
  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    return
  }
  const timer = new Promise<'late'>((r) => setTimeout(() => r('late'), 5000))
  if ((await Promise.race([exited, timer])) === 'late') {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      /* already gone */
    }
  }
}
