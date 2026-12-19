// `trazo shot <view> --out <file.png> [--width 1280]`: a picture of one view of the viewer, for a
// report or a pull-request comment. It serves the viewer on a free port of 127.0.0.1, opens the
// view in headless Chromium, waits for the page's `data-ready`, saves the PNG and stops both. The
// viewer is served read-only: the published look, every write refused.
// Nothing is uploaded.

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { shootPage } from '@trazo/provider-playwright/shot'
import { appDir, serve } from '@trazo/viewer'
import { open, positiveInt } from './context.ts'
import { EXIT, printJson, UsageError } from './output.ts'

/** The viewer's views, as its address names them after `#`. */
export const VIEWS = ['overview', 'map', 'review', 'screen', 'flows', 'runs', 'agent'] as const

export const SHOT_USAGE =
  'Usage: trazo shot <view> --out <file.png> [--width 1280] [--env name] [--config path] [--json]\n' +
  `  <view> is one of ${VIEWS.join(', ')}, with options after "?": map?whole, map?whole&all (fitted to every screen), map?flow=<flow>, screen?screen=<target/screen>`

export interface ShotArgs {
  view: string // the address after the viewer's root, such as `#map?whole`
  out: string // absolute
  width: number
  height: number
  config?: string
  env?: string
  json: boolean
}

const options = {
  out: { type: 'string' },
  width: { type: 'string' },
  config: { type: 'string' },
  env: { type: 'string' },
  json: { type: 'boolean', default: false },
} as const

/** The command line after `shot`. Throws a UsageError on anything it cannot take. */
export function parseShotArgs(argv: string[], cwd: string): ShotArgs {
  let parsed: ReturnType<
    typeof parseArgs<{ args: string[]; allowPositionals: true; options: typeof options }>
  >
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options })
  } catch (e) {
    throw new UsageError(`${(e as Error).message}\n${SHOT_USAGE}`)
  }
  const { values, positionals } = parsed
  if (positionals.length !== 1) throw new UsageError(`Name one view.\n${SHOT_USAGE}`)
  const view = `#${(positionals[0] as string).replace(/^\/?#?/, '')}`
  const name = view.slice(1).split('?')[0] ?? ''
  if (!(VIEWS as readonly string[]).includes(name))
    throw new UsageError(`There is no view \`${name}\`.\n${SHOT_USAGE}`)
  if (!values.out) throw new UsageError(`Give the picture's file with --out.\n${SHOT_USAGE}`)
  if (!/\.png$/i.test(values.out)) throw new UsageError('--out names a .png file.')
  const width = positiveInt(values.width, 'width') ?? 1280
  if (width < 320 || width > 3840) throw new UsageError('--width takes 320 to 3840.')
  const args: ShotArgs = {
    view,
    out: resolve(cwd, values.out),
    width,
    height: 800,
    json: values.json ?? false,
  }
  if (values.config !== undefined) args.config = values.config
  if (values.env !== undefined) args.env = values.env
  return args
}

export async function shotCommand(argv: string[], cwd: string): Promise<number> {
  const args = parseShotArgs(argv, cwd)
  if (!existsSync(resolve(appDir, 'index.html')))
    throw new Error('The viewer app is not built yet: run `bun run --cwd packages/viewer build`.')
  const { config, store } = open(args.config, cwd, args.env)
  store.close()
  if (!args.json) console.error('Building the model…')
  // The published look: a picture for a report has no Accept button that would do nothing.
  const served = await serve({ config, port: 0, readOnly: true })
  try {
    await shootPage({
      url: `${served.url}${args.view}`,
      out: args.out,
      width: args.width,
      height: args.height,
      ready: 'html[data-ready]',
    })
  } finally {
    await served.close()
  }
  if (args.json) printJson({ ok: true, file: args.out, view: args.view, width: args.width })
  else console.log(`Wrote ${args.out} (${args.view}, ${args.width} px wide).`)
  return EXIT.ok
}
