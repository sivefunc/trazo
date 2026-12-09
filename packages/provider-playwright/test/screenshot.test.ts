// The web screenshot in a real headless Chromium. The still-screen wait reads the element tree, and
// an element that fades in has the same tree all along: without this, a capture could catch it
// half drawn, in one run and not in the next.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { playwrightProvider } from '../src/index.ts'

// A black square that fades in over 30 s from a white page, as React Native Reanimated's entering
// animations do on the web (a CSS animation).
const PAGE = `<!doctype html><title>t</title><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body { margin: 0; background: #fff }
@keyframes aparece { from { opacity: 0 } to { opacity: 1 } }
.box { position: absolute; left: 0; top: 0; width: 100px; height: 100px; background: #000;
  animation: aparece 30s forwards }</style>
<div class="box" data-testid="box"></div>`

/** The red, green and blue of one pixel of a PNG, read in a page of its own. */
async function pixel(png: Uint8Array, x: number, y: number): Promise<number[]> {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    const url = `data:image/png;base64,${Buffer.from(png).toString('base64')}`
    return await page.evaluate(
      async ([src, px, py]) => {
        const img = new Image()
        img.src = src as string
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = img.width
        canvas.height = img.height
        const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
        ctx.drawImage(img, 0, 0)
        return Array.from(ctx.getImageData(px as number, py as number, 1, 1).data.slice(0, 3))
      },
      [url, x, y] as const,
    )
  } finally {
    await browser.close()
  }
}

test('a screenshot shows an element that is fading in as it ends, not half drawn', async () => {
  const server = createServer((_q, s) => {
    s.setHeader('content-type', 'text/html')
    s.end(PAGE)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const runDir = mkdtempSync(join(tmpdir(), 'trazo-shot-'))
  const session = await playwrightProvider().start(
    { name: 'app', kind: 'app', web: `http://127.0.0.1:${port}/` },
    'web',
    { runDir, configDir: runDir, log: () => {} },
  )
  try {
    await session.relaunch()
    const png = await session.screenshot()
    // The middle of the square, at the app's scale of 2.
    const [r, g, b] = await pixel(png, 100, 100)
    assert.ok(
      (r as number) < 30 && (g as number) < 30 && (b as number) < 30,
      `the square is black, not gray: ${r},${g},${b}`,
    )
  } finally {
    await session.stop()
    await new Promise((r) => server.close(r))
    rmSync(runDir, { recursive: true, force: true })
  }
})
