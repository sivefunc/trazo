// A plain Maestro flow with every step as it ran, for `maestro test` by hand. Steps arrive with
// their values filled in. Each flow starts with a fresh app.

import type { ResolvedStep } from '@trazo/format'
import {
  type Command,
  type CompileContext,
  compileStep,
  escapeRegExp,
  flowYaml,
} from './compile.ts'

export function replayFlow(appId: string, steps: ResolvedStep[], ctx: CompileContext): string {
  const commands: Command[] = []
  let previous = Number.POSITIVE_INFINITY
  for (const step of steps) {
    if (step.index <= previous) commands.push({ launchApp: { appId, clearState: true } })
    previous = step.index
    let pieces: ReturnType<typeof compileStep>
    try {
      pieces = compileStep(step, ctx)
    } catch {
      continue // validate keeps unsupported actions out; nothing to replay
    }
    for (const p of pieces) {
      if (p.kind === 'run') commands.push(...p.commands)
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
  return flowYaml(appId, commands)
}
