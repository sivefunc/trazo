// A picture of one web page, for `trazo shot`: headless Chromium opens the page, waits until it
// says it is ready, and saves a PNG. Local only: the picture is written to a file, nothing is sent.

import { chromium } from 'playwright'

export interface PageShot {
  url: string
  out: string // the picture's path: `.jpg` writes a JPEG, anything else a PNG
  width: number // CSS pixels
  height: number
  /** A selector that is there once the page is ready to be pictured. */
  ready: string
  /** How long to wait for `ready`; default 60 s. */
  timeoutMs?: number
}

/** Opens `url`, waits for `ready`, writes the picture and closes the browser on every way out. */
export async function shootPage(s: PageShot): Promise<void> {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: s.width, height: s.height } })
    await page.goto(s.url)
    try {
      await page.waitForSelector(s.ready, { state: 'attached', timeout: s.timeoutMs ?? 60_000 })
    } catch {
      throw new Error(
        `The page at ${s.url} did not say it was ready (${s.ready}) within ${Math.round((s.timeoutMs ?? 60_000) / 1000)} s.`,
      )
    }
    // A JPEG for a link preview: chat apps take a small picture, and a map's PNG is several times larger.
    if (/\.jpe?g$/i.test(s.out)) await page.screenshot({ path: s.out, type: 'jpeg', quality: 85 })
    else await page.screenshot({ path: s.out, type: 'png' })
  } finally {
    await browser.close()
  }
}
