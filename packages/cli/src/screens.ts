// `trazo screens [--target t] [--profile p]`: every known screen with its elements, from the
// accepted capture, else the latest one, so an agent writes selectors that exist.

import { flatten, isBaseline, isPhone } from '@trazo/diff'
import type { ElementNode } from '@trazo/provider-api'
import { open } from './context.ts'
import { EXIT, printJson } from './output.ts'

export interface ScreensArgs {
  target?: string
  profile?: string
  config?: string
  env?: string // `--env`: the environment whose store is read
  json: boolean
  cwd: string
}

interface Element {
  role: string
  text?: string
  id?: string
}

export async function screensCommand(args: ScreensArgs): Promise<number> {
  const { store } = open(args.config, args.cwd, args.env)
  try {
    const out = []
    for (const s of store.screens()) {
      if (args.target !== undefined && s.target !== args.target) continue
      if (args.profile !== undefined && s.profile !== args.profile) continue
      const accepted = store.accepted(s.target, s.name, s.profile)
      const all = store.captures(s.target, s.name, s.profile)
      // A loading, error or not-found capture shows a moment, not the screen's elements (spec 6.5).
      const latest = all.filter((c) => c.result === 'ok' && c.tree && isBaseline(c.status)).at(-1)
      // One profile is one platform: the status bar is left out on phones only.
      const phone = isPhone(all[0]?.platform ?? '')
      const tree = accepted?.tree ?? latest?.tree
      const elements: Element[] = []
      if (tree) {
        const root = JSON.parse(new TextDecoder().decode(store.read(tree))) as ElementNode
        for (const f of flatten(root, phone)) {
          const e: Element = { role: f.role }
          if (f.text !== undefined) e.text = f.text
          if (f.id !== undefined) e.id = f.id
          elements.push(e)
        }
      }
      out.push({
        screen: `${s.target}/${s.name}`,
        profile: s.profile,
        from: accepted ? 'accepted' : 'latest',
        run: accepted ? null : (latest?.run ?? null),
        ...(accepted ? { acceptedAt: accepted.at } : {}),
        image: accepted
          ? store.path(accepted.image, 'png')
          : latest?.image
            ? store.path(latest.image, 'png')
            : null,
        elements,
      })
    }
    if (args.json) printJson({ ok: true, screens: out })
    else
      for (const s of out) {
        console.log(
          `${s.screen} ${s.profile} (${s.from === 'accepted' ? 'accepted' : `latest, run ${s.run ?? '?'}`})`,
        )
        for (const e of s.elements)
          console.log(
            `  ${e.role}${e.id ? ` id: ${e.id}` : ''}${e.text !== undefined ? ` "${e.text}"` : ''}`,
          )
      }
    return EXIT.ok
  } finally {
    store.close()
  }
}
