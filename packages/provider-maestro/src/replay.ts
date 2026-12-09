// A plain Maestro flow with every step as it ran, for `maestro test` by hand. Steps arrive with
// their values filled in. Each flow starts with a fresh app. A piece that passed through the text
// of an `{ id, text }` selector is written in its text form, as it ran.

import type { ResolvedStep } from '@trazo/format'
import {
  type Command,
  type CompileContext,
  compileStep,
  ERASE_CHARACTERS,
  escapeRegExp,
  eraseText,
  flowYaml,
  launchApp,
} from './compile.ts'
import { keychainReset } from './device.ts'

/** For a step, the pieces (by index) that ran in their text form; none when left out. */
export type UsedText = (step: ResolvedStep) => ReadonlySet<number> | undefined

export function replayFlow(
  appId: string,
  flows: ResolvedStep[][],
  ctx: CompileContext,
  usedText: UsedText = () => undefined,
  /** The simulator whose keychain the run wiped before each flow (`resetKeychain`), to say so. */
  keychain?: string,
): string {
  const commands: Command[] = []
  for (const steps of flows) {
    if (steps.length > 0) commands.push(launchApp(appId))
    for (const step of steps) {
      let pieces: ReturnType<typeof compileStep>
      try {
        pieces = compileStep(step, ctx)
      } catch {
        continue // validate keeps unsupported actions out; nothing to replay
      }
      const text = usedText(step)
      for (const [i, p] of pieces.entries()) {
        if (p.kind === 'run')
          commands.push(...(text?.has(i) && p.fallback ? p.fallback : p.commands))
        // Waiting for the photo in the picker needs the photo library, which Maestro cannot read.
        else if (p.kind === 'picker') continue
        // The run erased what the tree showed in the field; a file run by hand cannot read it.
        else if (p.kind === 'erase') commands.push(eraseText(ERASE_CHARACTERS))
        // `expect.text` is read from the tree by the provider; Maestro checks the text is shown.
        else
          commands.push({
            extendedWaitUntil: {
              visible: p.equals.length > 0 ? escapeRegExp(p.equals) : '.*',
              timeout: p.timeout,
            },
          })
      }
    }
  }
  const uploads = flows.some((f) =>
    f.some((s) => s.do?.some((a) => typeof a === 'object' && 'upload' in a)),
  )
  // The run added a fresh copy of each file; a file added again by hand keeps its own date.
  const note =
    uploads && ctx.platform === 'ios'
      ? '# The photo picker takes the newest photo, and the simulator dates a photo by its file:\n# before running this by hand, copy each addMedia file to a new file and point addMedia at it.\n'
      : ''
  // Maestro cannot wipe the keychain; the run did it with simctl before each flow.
  const reset = keychain
    ? `# Before each flow the run wiped the simulator's whole keychain (resetKeychain), not only the app's:\n#   xcrun ${keychainReset(keychain).join(' ')}\n`
    : ''
  // A secret reaches the replay hidden as `<secret NAME>`; Maestro reads `${NAME}` from `-e NAME=…`.
  const yaml = flowYaml(appId, commands).replace(/<secret ([A-Za-z_][A-Za-z0-9_]*)>/g, '$${$1}')
  const names = [...new Set([...yaml.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1]))]
  const secrets = names.length
    ? `# Typed secrets come from the environment, as in the run: maestro test ${names.map((n) => `-e ${n}=…`).join(' ')} <this file>\n`
    : ''
  return `${reset}${note}${secrets}${yaml}`
}
