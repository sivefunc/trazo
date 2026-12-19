// `trazo publish --out <dir>`: the viewer as a static, read-only folder (the app, the model, the
// screenshots it shows). It does not upload: where the folder is hosted is up to the project.
// With `publishUrl` in the config it also writes the link preview's picture: the export's own map,
// so redacted screens and the cut show as the export has them.

import { join, resolve } from 'node:path'
import { shootPage } from '@trazo/provider-playwright/shot'
import { checkOut, PREVIEW, publish, serveFolder } from '@trazo/viewer'
import { open } from './context.ts'
import { EXIT, printJson, UsageError } from './output.ts'

export interface PublishArgs {
  out?: string
  config?: string
  env?: string // `--env`: the environment whose store is read
  since?: string // `--since`: the first run to export; else the config's `publishSince`
  json: boolean
  cwd: string
}

export async function publishCommand(args: PublishArgs): Promise<number> {
  if (!args.out)
    throw new UsageError('Usage: trazo publish --out <dir> [--since run|date-time] [--config path]')
  const out = resolve(args.cwd, args.out)
  try {
    checkOut(out)
  } catch (e) {
    throw new UsageError((e as Error).message)
  }
  const { config, store } = open(args.config, args.cwd, args.env)
  store.close()
  let done: Awaited<ReturnType<typeof publish>>
  try {
    done = await publish({
      config,
      out,
      ...(args.since !== undefined ? { since: args.since } : {}),
      log: (line) => console.error(line),
    })
  } catch (e) {
    // A cut that names no run and no time, or leaves no run, is the caller's to fix.
    if (/neither a run|No run of this store/.test((e as Error).message))
      throw new UsageError((e as Error).message)
    throw e
  }
  if (config.publishUrl) {
    console.error('Taking the link preview picture of the map…')
    const served = await serveFolder(out)
    try {
      await shootPage({
        url: `${served.url}#map?whole&all`,
        out: join(out, PREVIEW),
        width: 1200,
        height: 630,
        ready: 'html[data-ready]',
      })
    } finally {
      await served.close()
    }
  }
  if (args.json) printJson({ ok: true, ...done })
  else
    console.log(
      `Wrote the read-only viewer to ${done.out}: ${done.images} screenshots, ${done.thumbs} thumbnails, ${(done.bytes / 1e6).toFixed(1)} MB.${done.redacted === undefined ? '' : ` ${done.redacted} screenshots redacted by the config's \`redact:\` rules.`}${done.since ? ` Runs from ${done.since.run ?? done.since.at} on.` : ''}`,
    )
  return EXIT.ok
}
