import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openStore } from '@trazo/store'

const child = new URL('interrupt-child.ts', import.meta.url).pathname
const cli = new URL('../src/main.ts', import.meta.url).pathname

async function freePort(): Promise<number> {
  const s = createServer()
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  const address = s.address()
  await new Promise((r) => s.close(r))
  if (!address || typeof address === 'string') throw new Error('no port')
  return address.port
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** A project with a three-step flow, and optionally one server the run starts. */
async function project(withServer: boolean): Promise<{ dir: string; pidFile: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-interrupt-'))
  const pidFile = join(dir, 'server.pid')
  let servers = ''
  if (withServer) {
    const port = await freePort()
    writeFileSync(
      join(dir, 'server.mjs'),
      `import { createServer } from 'node:http'\nimport { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid))\ncreateServer((q, s) => s.end('ok')).listen(${port}, '127.0.0.1')\n`,
    )
    servers = `servers:\n  - name: s\n    command: node server.mjs\n    ready: http://127.0.0.1:${port}/\n`
  }
  writeFileSync(
    join(dir, 'flows.config.yaml'),
    `flows: flows\nstore: .trazo\n${servers}targets:\n  mobile:\n    kind: app\n    web: http://127.0.0.1:1\n`,
  )
  mkdirSync(join(dir, 'flows'))
  writeFileSync(
    join(dir, 'flows', 'three.flow.yaml'),
    'name: three\ntitle: Three screens\nsteps:\n  - on: mobile\n    screen: a\n  - on: mobile\n    screen: b\n  - on: mobile\n    screen: c\n',
  )
  return { dir, pidFile }
}

/** Starts the run and resolves once step 2 is under way. */
function start(dir: string) {
  const p = spawn(process.execPath, [child], {
    env: { ...process.env, TRAZO_INTERRUPT_DIR: dir },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let out = ''
  const exited = new Promise<number | null>((r) => p.on('exit', (code) => r(code)))
  const atStep2 = new Promise<void>((resolve, reject) => {
    p.stdout.on('data', (b: Buffer) => {
      out += b.toString('utf8')
      if (out.includes('STEP2')) resolve()
    })
    p.on('exit', () => reject(new Error(`the run ended before step 2:\n${out}`)))
  })
  return { p, atStep2, exited, out: () => out }
}

test('SIGTERM in the middle: the run and flow read interrupted, done steps stay, all stops', async () => {
  const { dir, pidFile } = await project(true)
  try {
    const r = start(dir)
    await r.atStep2
    const serverPid = Number(readFileSync(pidFile, 'utf8'))
    assert.ok(alive(serverPid))
    r.p.kill('SIGTERM')
    assert.equal(await r.exited, 143)

    const line = r
      .out()
      .split('\n')
      .find((l) => l.startsWith('RESULT '))
    const result = JSON.parse(line?.slice(7) ?? '{}')
    assert.equal(result.result, 'interrupted')
    assert.equal(result.signal, 'SIGTERM')
    assert.deepEqual(
      result.flows.map((f: { name: string; result: string; steps: unknown[] }) => [
        f.name,
        f.result,
        f.steps.length,
      ]),
      [['three', 'interrupted', 1]],
    )

    assert.ok(existsSync(join(dir, 'stopped')), 'the session was stopped')
    // An orphan once the run ends: on Linux its number is taken until init collects it, a moment later.
    const until = Date.now() + 2000
    while (alive(serverPid) && Date.now() < until)
      await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(alive(serverPid), false, 'the server the run started was stopped')
    const store = openStore(join(dir, '.trazo'))
    const run = store.runs()[0]
    assert.equal(run?.result, 'interrupted')
    assert.ok(run?.finished)
    assert.deepEqual(
      store.flowRuns(run?.id ?? '').map((f) => f.result),
      ['interrupted'],
    )
    assert.deepEqual(
      store.steps(run?.id ?? '').map((s) => [s.index, s.screen, s.result]),
      [[1, 'a', 'ok']],
    )
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('kill -9 in the middle: `trazo runs` reads the run as interrupted, never running', async () => {
  const { dir } = await project(false)
  try {
    const r = start(dir)
    await r.atStep2
    r.p.kill('SIGKILL')
    await r.exited
    const out = JSON.parse(
      execFileSync(
        process.execPath,
        [cli, 'runs', '--config', join(dir, 'flows.config.yaml'), '--json'],
        {
          encoding: 'utf8',
        },
      ),
    )
    assert.equal(out.runs.length, 1)
    assert.equal(out.runs[0].result, 'interrupted')
    assert.deepEqual(out.runs[0].flows, [{ flow: 'three', result: 'interrupted' }])
    const store = openStore(join(dir, '.trazo'))
    // Step 1 was written when it ended, not at the end of the flow.
    assert.deepEqual(
      store.steps(out.runs[0].id).map((s) => [s.index, s.result]),
      [[1, 'ok']],
    )
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
