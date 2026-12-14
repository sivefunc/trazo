// A run that the interrupt test stops with a signal. It does nothing unless TRAZO_INTERRUPT_DIR
// names a project folder (`node --test` also loads this file). A fake provider stands in for
// Playwright: step 2 never returns until the session stops, and the session writes `stopped`.

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig } from '@trazo/format'
import type { Provider, Session } from '@trazo/provider-api'
import { run } from '@trazo/runner'
import { openStore } from '@trazo/store'

/** A 1 × 1 PNG: the store reads a screenshot to keep it as WebP. */
const WHITE_PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC'

const dir = process.env.TRAZO_INTERRUPT_DIR
if (dir) {
  const config = loadConfig(join(dir, 'flows.config.yaml'))
  let release: (() => void) | undefined
  let screen = 'start'
  const session: Session = {
    profile: 'web-390',
    async relaunch() {},
    async step(step) {
      if (step.index === 2) {
        process.stdout.write('STEP2\n')
        // A timer keeps the process up, as a real provider's open socket would.
        const busy = setInterval(() => {}, 1000)
        await new Promise<void>((r) => {
          release = r
        })
        clearInterval(busy)
        throw new Error('The session stopped.')
      }
      screen = step.screen ?? screen
      return { ok: true, ms: 1 }
    },
    async screenshot() {
      return Buffer.from(WHITE_PIXEL, 'base64')
    },
    async tree() {
      return { role: 'group', text: screen, children: [] }
    },
    async read() {
      return ''
    },
    replay() {
      return undefined
    },
    async stop() {
      writeFileSync(join(dir, 'stopped'), 'yes')
      release?.()
    },
  }
  const fake: Provider = {
    missing: async () => [],
    async info() {
      return { name: 'fake', version: '1', platforms: ['web'], actions: [], selectors: ['text'] }
    },
    async start() {
      return session
    },
  }
  const store = openStore(join(dir, '.trazo'))
  const result = await run({
    config,
    flows: ['three'],
    platform: 'web',
    providers: { playwright: fake },
    store,
  })
  process.stdout.write(`RESULT ${JSON.stringify(result)}\n`)
  store.close()
}
