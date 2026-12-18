// The helper's side of the link: it says hello, then asks Trazo for the next command and posts each
// result, for as long as the app runs. Trazo down or not listening: it tries again a second later.

import type { AgentCommand, AgentHello, AgentResult } from './protocol.ts'

type Fetch = (
  url: string,
  init?: Record<string, unknown>,
) => Promise<{ status: number; json(): Promise<unknown> }>

export interface Link {
  url: string // Trazo's address, such as http://127.0.0.1:8735
  hello: AgentHello
  fetch: Fetch
  sleep(ms: number): Promise<void>
  handle(c: AgentCommand & { id: number }): Promise<AgentResult>
  /** Tests stop the loop; an app never does. */
  stop?: () => boolean
}

const json = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

/** How long a helper whose start Trazo saw replaced waits before it says hello again (to a later run). */
export const REPLACED_MS = 5000

export async function serve(link: Link): Promise<void> {
  const { url, hello } = link
  const boot = encodeURIComponent(hello.boot)
  let said = false
  // A command's result not yet taken by Trazo: posted again before the next ask, never run twice.
  let result: AgentResult | undefined
  while (!link.stop?.()) {
    try {
      if (!said) {
        const r = await link.fetch(`${url}/agent/hello`, json(hello))
        if (r.status === 410) {
          // Trazo heard a later start of the app than this one: it is not this run's app. A later run may be.
          result = undefined
          await link.sleep(REPLACED_MS)
          continue
        }
        if (r.status !== 200) throw new Error(`hello: ${r.status}`)
        said = true
      }
      if (result) {
        const r = await link.fetch(`${url}/agent/result?boot=${boot}`, json(result))
        // 409, 410: that start is not Trazo's any more; nobody waits for the result.
        if (r.status !== 200 && r.status !== 409 && r.status !== 410)
          throw new Error(`result: ${r.status}`)
        result = undefined
      }
      const r = await link.fetch(`${url}/agent/next?boot=${boot}`)
      if (r.status === 204) continue
      if (r.status === 409 || r.status === 410) {
        // 409: Trazo does not know this start (it started after the hello): say hello again. 410: it heard a later
        // start of the app, which is the one it drives now: do not take it back.
        said = false
        if (r.status === 410) await link.sleep(REPLACED_MS)
        continue
      }
      if (r.status !== 200) throw new Error(`next: ${r.status}`)
      const c = (await r.json()) as AgentCommand & { id: number }
      result = await link.handle(c)
    } catch {
      said = false
      await link.sleep(1000)
    }
  }
}
