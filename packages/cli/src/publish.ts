// `trazo publish --out <dir>`: the viewer as a static, read-only folder (the app, the model, the
// screenshots it shows). It does not upload: where the folder is hosted is up to the project.

import { resolve } from 'node:path'
import { checkOut, publish } from '@trazo/viewer'
import { open } from './context.ts'
import { EXIT, printJson, UsageError } from './output.ts'

export interface PublishArgs {
  out?: string
  config?: string
  env?: string // `--env`: the environment whose store is read
  json: boolean
  cwd: string
}

export async function publishCommand(args: PublishArgs): Promise<number> {
  if (!args.out) throw new UsageError('Usage: trazo publish --out <dir> [--config path]')
  const out = resolve(args.cwd, args.out)
  try {
    checkOut(out)
  } catch (e) {
    throw new UsageError((e as Error).message)
  }
  const { config, store } = open(args.config, args.cwd, args.env)
  store.close()
  const done = await publish({
    config,
    out,
    log: (line) => console.error(line),
  })
  if (args.json) printJson({ ok: true, ...done })
  else
    console.log(
      `Wrote the read-only viewer to ${done.out}: ${done.images} screenshots, ${done.thumbs} thumbnails, ${(done.bytes / 1e6).toFixed(1)} MB.${done.redacted === undefined ? '' : ` ${done.redacted} screenshots redacted by the config's \`redact:\` rules.`}`,
    )
  return EXIT.ok
}
