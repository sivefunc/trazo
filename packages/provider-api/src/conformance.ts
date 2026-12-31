// The conformance check: a provider works when every check passes on its platforms. The flows
// in `conformance/flows/` use only the sample app; each step's `landmarks` are what its screen
// must contain. It starts a real session, so it runs where a browser or a device may run.

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  type Flow,
  type Platform,
  parseFlow,
  resolve,
  type Selector,
  type TargetConfig,
} from '@trazo/format'
import { findBy } from './tree.ts'
import type { ElementNode, Provider, Session, StartOptions } from './types.ts'

export interface ConformanceCheck {
  check: string
  ok: boolean
  detail?: string
}

const flowsDir = fileURLToPath(new URL('../conformance/flows/', import.meta.url))

export function conformanceFlows(): Flow[] {
  return readdirSync(flowsDir)
    .filter((f) => f.endsWith('.flow.yaml'))
    .sort()
    .map((f) => {
      const { flow, diagnostics } = parseFlow(join(flowsDir, f), flowsDir)
      if (!flow)
        throw new Error(`The conformance flow ${f} is not valid: ${diagnostics[0]?.message}`)
      return flow
    })
}

export async function runConformance(
  provider: Provider,
  target: TargetConfig,
  platform: Platform,
  opts: StartOptions,
): Promise<ConformanceCheck[]> {
  const results: ConformanceCheck[] = []
  const check = (name: string, ok: boolean, detail?: string) => {
    results.push(detail === undefined ? { check: name, ok } : { check: name, ok, detail })
    opts.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
  }

  const info = await provider.info()
  check(`${info.name} lists the platform ${platform}`, info.platforms.includes(platform))
  const flows = conformanceFlows()
  const byName = new Map(flows.map((f) => [f.name, f]))
  const session = await provider.start(target, platform, opts)
  try {
    for (const flow of flows) {
      await session.relaunch()
      for (const step of resolve(flow.name, byName, platform)) {
        const name = `${flow.name} step ${step.index}${step.screen ? ` (${step.screen})` : ''}`
        const result = await session.step({ ...step, on: target.name }, {})
        check(`${name} runs`, result.ok, result.error)
        if (!result.ok) break
        const png = await session.screenshot()
        check(`${name} screenshot is a PNG`, isPng(png))
        for (const landmark of step.landmarks ?? []) {
          const found = await waitFor(session, landmark, 5000)
          check(`${name} shows ${label(landmark)}`, found)
        }
        for (const e of step.expect ?? []) {
          if (!('text' in e)) continue
          const value = await session.read(e.text.of).catch((err: unknown) => `(${String(err)})`)
          check(
            `${name} reads ${label(e.text.of)} as "${e.text.equals}"`,
            value === e.text.equals,
            `read "${value}"`,
          )
        }
      }
    }
  } finally {
    await session.stop()
  }
  return results
}

async function waitFor(session: Session, selector: Selector, ms: number): Promise<boolean> {
  const until = Date.now() + ms
  for (;;) {
    const tree: ElementNode = await session.tree()
    if (findBy(tree, selector)) return true
    if (Date.now() > until) return false
    await new Promise((r) => setTimeout(r, 250))
  }
}

function isPng(bytes: Uint8Array): boolean {
  return [0x89, 0x50, 0x4e, 0x47].every((b, i) => bytes[i] === b)
}

function label(selector: Selector): string {
  if (typeof selector === 'string') return `"${selector}"`
  if ('contains' in selector) return `a text with "${selector.contains}"`
  return 'id' in selector ? `#${selector.id}` : `"${selector.text}"`
}
