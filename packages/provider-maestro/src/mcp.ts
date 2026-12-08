// One `maestro mcp` process over stdio: start it, check its tools and version, call a tool.

import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { promisify } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const run = promisify(execFile)

export const CALL_TIMEOUT = 300_000
const NEEDED_TOOLS = ['run', 'inspect_screen'] as const

/** `MAESTRO_BIN`, else `~/.maestro/bin/maestro`. */
export function maestroBin(): string {
  return process.env.MAESTRO_BIN ?? `${homedir()}/.maestro/bin/maestro`
}

/** `maestro --version`: its last line, for example "2.13.0". */
export async function maestroVersion(bin: string): Promise<string> {
  try {
    const { stdout } = await run(bin, ['--version'], { timeout: 60_000 })
    return stdout.trim().split('\n').pop()?.trim() ?? ''
  } catch (e) {
    throw new Error(`Maestro did not answer \`${bin} --version\`: ${firstLine(e)}`)
  }
}

/** Supported: 2.13.0 or later, below 3. The MCP tools are newer than the CLI and may change. */
export function versionSupported(version: string): boolean {
  const m = version.match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!m) return false
  const [major, minor] = [Number(m[1]), Number(m[2])]
  return major === 2 && minor >= 13
}

type Content = { type: string; text?: string; data?: string; mimeType?: string }

export class Maestro {
  private client: Client
  private log: (line: string) => void
  private device: string

  private constructor(client: Client, device: string, log: (line: string) => void) {
    this.client = client
    this.device = device
    this.log = log
  }

  static async open(bin: string, device: string, log: (line: string) => void): Promise<Maestro> {
    const transport = new StdioClientTransport({
      command: bin,
      args: ['mcp', '--no-viewer'],
      env: { ...process.env, PATH: `${dirOf(bin)}:${process.env.PATH ?? ''}` } as Record<
        string,
        string
      >,
      stderr: 'ignore',
    })
    const client = new Client({ name: 'trazo', version: '0.0.0' })
    const started = Date.now()
    try {
      await client.connect(transport)
    } catch (e) {
      throw new Error(`\`maestro mcp\` did not start: ${firstLine(e)}`)
    }
    let tools: { name: string }[]
    try {
      ;({ tools } = await client.listTools())
    } catch (e) {
      await client.close().catch(() => {})
      throw new Error(`\`maestro mcp\` did not list its tools: ${firstLine(e)}`)
    }
    const names = new Set(tools.map((t) => t.name))
    const missing = NEEDED_TOOLS.filter((t) => !names.has(t))
    if (missing.length > 0) {
      await client.close()
      throw new Error(
        `\`maestro mcp\` lacks the tool${missing.length > 1 ? 's' : ''} ${missing.join(', ')}; this Maestro version is not supported.`,
      )
    }
    log(`maestro mcp started in ${Date.now() - started} ms`)
    return new Maestro(client, device, log)
  }

  /** Calls a tool on the device. Throws with Maestro's own message when the tool fails. */
  async call(tool: string, args: Record<string, unknown> = {}): Promise<Content[]> {
    const started = Date.now()
    let content: Content[] = []
    let error: string | undefined
    try {
      const res = await this.client.callTool(
        { name: tool, arguments: { device_id: this.device, ...args } },
        undefined,
        { timeout: CALL_TIMEOUT },
      )
      content = (res.content ?? []) as Content[]
      error = res.isError ? textOf(content) || 'Unknown error' : failureIn(content)
    } catch (e) {
      error = firstLine(e)
    }
    this.log(`maestro ${tool} ${Date.now() - started} ms${error ? `: ${error}` : ''}`)
    if (error !== undefined) throw new Error(error)
    return content
  }

  /** `run` with a whole Maestro flow (header and commands). */
  async run(yaml: string): Promise<void> {
    await this.call('run', { yaml })
  }

  async inspect(): Promise<string> {
    return textOf(await this.call('inspect_screen'))
  }

  async close(): Promise<void> {
    await this.client.close().catch(() => {})
  }
}

function dirOf(path: string): string {
  return path.slice(0, path.lastIndexOf('/')) || '.'
}

function textOf(content: Content[]): string {
  return content
    .filter((c) => c.type === 'text')
    .map((c) => c.text ?? '')
    .join('\n')
}

/** `run` answers JSON with `success`; a failed flow may come back without `isError`. */
function failureIn(content: Content[]): string | undefined {
  const text = textOf(content)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (parsed === null || typeof parsed !== 'object') return undefined
  const r = parsed as { success?: unknown; error?: unknown; message?: unknown }
  if (r.success !== false) return undefined
  return String(r.error ?? r.message ?? 'Unknown error')
}

export function firstLine(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e)
  const line = (text.split('\n').find((l) => l.trim() !== '') ?? '').trim()
  return line.endsWith('.') ? line : `${line}.`
}
