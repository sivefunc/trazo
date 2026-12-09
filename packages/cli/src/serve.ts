// `trazo serve [--port 4300]`: the viewer on 127.0.0.1, where a person can accept and label.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { appDir, serve } from '@trazo/viewer'
import { open, positiveInt } from './context.ts'
import { EXIT } from './output.ts'

export interface ServeArgs {
  port?: string
  config?: string
  env?: string // `--env`: the environment whose store is read
  cwd: string
}

export async function serveCommand(args: ServeArgs): Promise<number> {
  const port = positiveInt(args.port, 'port') ?? 4300
  const { config, store } = open(args.config, args.cwd, args.env)
  store.close()
  if (!existsSync(join(appDir, 'index.html')))
    console.error('The viewer app is not built yet: run `bun run --cwd packages/viewer build`.')
  console.error('Building the model…')
  const served = await serve({ config, port, log: (line) => console.error(line) })
  console.log(`Trazo viewer on ${served.url}`)
  const stop = () => {
    void served.close().then(() => process.exit(EXIT.ok))
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  return EXIT.ok
}
