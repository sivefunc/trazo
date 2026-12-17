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

export async function serve(link: Link): Promise<void> {
  const { url, hello } = link
  let said = false
  while (!link.stop?.()) {
    try {
      if (!said) {
        await link.fetch(`${url}/agent/hello`, json(hello))
        said = true
      }
      const r = await link.fetch(`${url}/agent/next?boot=${encodeURIComponent(hello.boot)}`)
      if (r.status === 204) continue
      if (r.status === 409) {
        // Trazo heard another start of the app since: say hello again.
        said = false
        continue
      }
      if (r.status !== 200) throw new Error(`next: ${r.status}`)
      const c = (await r.json()) as AgentCommand & { id: number }
      const result = await link.handle(c)
      await link.fetch(`${url}/agent/result?boot=${encodeURIComponent(hello.boot)}`, json(result))
    } catch {
      said = false
      await link.sleep(1000)
    }
  }
}
