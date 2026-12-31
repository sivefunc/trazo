// The web provider: the app's web build (phone-sized) and the sites (desktop-sized), through
// Playwright. One Chromium per provider, one browser context per session.

import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import {
  type Action,
  type FlowPermissions,
  held,
  missingUpload,
  type Platform,
  type ResolvedStep,
  type ScreenExpect,
  type Selector,
  type TargetConfig,
  uploadPath,
} from '@trazo/format'
import type {
  ElementNode,
  Provider,
  ProviderInfo,
  Session,
  StartOptions,
  StepResult,
} from '@trazo/provider-api'
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Locator,
  type Page,
  selectors,
} from 'playwright'
import {
  blurPassword,
  clickAgain,
  either,
  isPassword,
  LISTED_GRACE_MS,
  LISTED_TEXT,
  listedText,
  ON_SCREEN,
  onScreen,
  label,
  locate,
  typeSecret,
  writeStorage,
} from './locate.ts'
import { dropFiles } from './drop.ts'
import { HOLD_MS, isScroll, noteScroll, SWIPE_STEPS, swipeEnd } from './gesture.ts'
import { browserPermissions } from './permissions.ts'
import { replayScript } from './replay.ts'
import { domTree } from './tree.ts'

const version: string = createRequire(import.meta.url)('playwright/package.json').version
const DEFAULT_TIMEOUT = 15000
// The `onScreen` engine, registered once per process: Playwright refuses a second one of the same name.
let engines: Promise<void> | undefined

export function playwrightProvider(): Provider {
  let browser: Promise<Browser> | undefined
  let open = 0

  return {
    async info(): Promise<ProviderInfo> {
      return {
        name: 'playwright',
        version,
        platforms: ['web'],
        // `localStorage`: a step's pairs, written before its `open`.
        actions: [
          'tap',
          'click',
          'longPress',
          'type',
          'scroll',
          'swipe',
          'back',
          'upload',
          'drop',
          'restart',
          'link',
          'wait',
          'open',
          'localStorage',
        ],
        selectors: ['text', 'id', 'contains'],
      }
    },

    async missing() {
      if (existsSync(chromium.executablePath())) return []
      // Its version: another one installs another Chromium, which this one does not look for.
      return [
        `Playwright's Chromium is not installed: \`bunx playwright@${version} install chromium\`.`,
      ]
    },

    async start(target: TargetConfig, platform: Platform, opts: StartOptions): Promise<Session> {
      if (platform !== 'web')
        throw new Error(`The playwright provider runs on web, not on ${platform}.`)
      if (target.kind === 'backend') {
        throw new Error(`The target \`${target.name}\` is a backend; the runner calls it itself.`)
      }
      const base = target.kind === 'app' ? target.web : target.url
      if (!base) {
        throw new Error(
          `The target \`${target.name}\` has no ${target.kind === 'app' ? '`web`' : '`url`'} in the config.`,
        )
      }
      const [lacks] = await this.missing(platform)
      if (lacks) throw new Error(lacks)
      // Before any context: the engine applies to the pages created after it is registered.
      engines ??= selectors
        .register(ON_SCREEN, onScreen)
        .then(() => selectors.register(LISTED_TEXT, listedText))
      await engines
      // The runner owns Ctrl-C and SIGTERM: it marks the run interrupted, then stops the sessions.
      browser ??= chromium.launch({
        headless: process.env.TRAZO_HEADED !== '1',
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
      })
      let launched: Browser
      try {
        launched = await browser
      } catch (e) {
        browser = undefined
        throw new Error(`Chromium did not start: ${firstLine(e)}`)
      }
      open++
      const session = new WebSession(launched, target, base, opts)
      session.onStop = async () => {
        open--
        if (open === 0 && browser) {
          const b = browser
          browser = undefined
          await (await b).close()
        }
      }
      await session.open()
      return session
    },
  }
}

class WebSession implements Session {
  profile: string
  onStop: () => Promise<void> = async () => {}
  private browser: Browser
  private target: TargetConfig
  private base: string
  private opts: StartOptions
  private viewport: { width: number; height: number }
  private mobile: boolean
  private context: BrowserContext | undefined
  private page: Page | undefined
  private console: string[] = []
  /** The step's last action, waits left out, was a scroll: the page notes whether one moves anything. */
  private scrolls = false
  private blockedHosts = new Map<string, number>()
  /** What each relaunch granted, in order: one per flow, for the replay script. */
  private launches: string[][] = []

  constructor(browser: Browser, target: TargetConfig, base: string, opts: StartOptions) {
    this.browser = browser
    this.target = target
    this.base = base
    this.opts = opts
    this.mobile = target.kind === 'app'
    this.viewport =
      target.viewport ?? (this.mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 })
    this.profile = `${this.mobile ? 'web' : 'site'}-${this.viewport.width}`
  }

  /** A new context; `grant`: the browser permissions the flow allows (a new context has none). */
  async open(grant: string[] = []): Promise<void> {
    await this.context?.close() // its pages with it
    this.page = undefined
    this.context = await this.browser.newContext({
      viewport: this.viewport,
      ...(grant.length > 0 ? { permissions: grant } : {}),
      ...(this.mobile ? { deviceScaleFactor: 2, isMobile: true } : {}),
      // `animations: off` (speed spec 3.3): the page sees `prefers-reduced-motion: reduce`.
      ...(this.opts.speed?.animations === 'off' ? { reducedMotion: 'reduce' as const } : {}),
    })
    this.context.setDefaultTimeout(DEFAULT_TIMEOUT)
    // Opening a page has its own limit (`openTimeout`): a deployed site over a slow link takes longer
    // to open than a local one, while every other wait keeps the usual one.
    this.context.setDefaultNavigationTimeout(this.target.openTimeout ?? DEFAULT_TIMEOUT)
    if (this.opts.network) await this.fence(this.context, this.opts.network.allow)
    await this.newPage()
  }

  /**
   * A new page in the context, the one before closed first: `restart` and `link` start the app anew
   * this way, with what the context keeps (cookies, localStorage, IndexedDB) and without what a page
   * keeps (its memory, its sessionStorage), as a cold start keeps an app's data and not its process.
   */
  private async newPage(): Promise<Page> {
    if (!this.context) throw new Error('The browser session is closed.')
    const old = this.page
    this.page = undefined
    await old?.close()
    const page = await this.context.newPage()
    page.on('console', (m) => this.remember(`console.${m.type()}: ${m.text()}`))
    page.on('pageerror', (e) => this.remember(`page error: ${e.message}`))
    this.page = page
    return page
  }

  /**
   * `network.allow`: every request of the context (its pages, the popups they open, their
   * WebSockets) to a host not on the list is aborted, and logged without its query or body,
   * which can carry what a flow typed. Requests to allowed hosts are not intercepted at all.
   */
  private async fence(context: BrowserContext, allow: string[]): Promise<void> {
    const hosts = new Set(allow)
    const off = (url: URL) => !passes(url, hosts)
    const note = (method: string, url: URL) => {
      const line = `blocked: ${method} ${url.protocol}//${url.host}${url.pathname}`
      this.remember(line)
      this.opts.log(line)
      this.blockedHosts.set(url.hostname, (this.blockedHosts.get(url.hostname) ?? 0) + 1)
    }
    await context.route(off, async (route) => {
      note(route.request().method(), new URL(route.request().url()))
      await route.abort('blockedbyclient').catch(() => {}) // the page may be gone already
    })
    // Not in every Playwright: WebSockets are then left as they are.
    if (typeof context.routeWebSocket === 'function')
      await context.routeWebSocket(off, async (ws) => {
        note('GET', new URL(ws.url()))
        await ws.close({ code: 1008, reason: 'blocked by network.allow' }).catch(() => {})
      })
  }

  blocked(): Record<string, number> {
    return Object.fromEntries(this.blockedHosts)
  }

  private remember(line: string): void {
    this.console.push(line)
    if (this.console.length > 20) this.console.shift()
  }

  private get p(): Page {
    if (!this.page) throw new Error('The browser session is closed.')
    return this.page
  }

  private urlFor(path: string): string {
    return `${this.base.replace(/\/$/, '')}/${path.replace(/^\//, '')}`
  }

  async relaunch(start?: { permissions?: FlowPermissions; fontScale?: number }): Promise<void> {
    // `trazo run` refuses such a flow on the web before it starts; this is for any other caller.
    if (start?.fontScale !== undefined)
      throw new Error(
        "`fontScale` is a phone's system text size, which a browser does not have; on the web, test large text with a narrow window (`--viewport 320x800`).",
      )
    // The flow's permissions hold for this context only: the next relaunch starts with none.
    const { grant, skipped } = browserPermissions(start?.permissions)
    if (skipped.length > 0)
      this.opts.log(
        `permissions: ${skipped.join(', ')} not given on the web, which has no such permission`,
      )
    // A new context, for the app as for a site: logged out, with nothing a flow left behind. Clearing
    // localStorage in the running page was not enough: a page can write it again before it unloads
    // (an app saving its draft on `pagehide`), and IndexedDB, caches and service workers were kept.
    await this.open(grant)
    this.console = []
    await this.p.goto(this.base)
    // Only a relaunch that worked is the replay's: the runner keeps no flow for one that threw, and an
    // entry for it would give the next flow these permissions.
    this.launches.push(grant)
  }

  async step(step: ResolvedStep, values: Record<string, string>): Promise<StepResult> {
    const s = fill(step, values)
    const started = Date.now()
    try {
      // First the page as the last step (or `relaunch`) left it: a password field it focused on
      // load (an `autofocus`) is caught here, before an action moves the focus elsewhere.
      await this.guard('Before the step')
      if (s.open !== undefined || s.localStorage !== undefined) {
        // The pairs go into the page the step opens (or reloads) as it starts, before its own scripts. Written
        // into the page that is there now, they could be gone before it leaves: a login guard that found no
        // session clears the stored one on its way to the login page, and so can a `pagehide` handler.
        const once =
          s.localStorage === undefined
            ? undefined
            : await this.p.addInitScript(writeStorage, s.localStorage)
        // Opened when the document is parsed, not when every image and font arrived: the step's landmarks,
        // waits and settle say when the screen is ready. On a deployed site a slow image kept `load` past
        // the timeout while the screen was already there.
        try {
          if (s.open === undefined) await this.p.reload({ waitUntil: 'domcontentloaded' })
          else
            await this.p
              .goto(this.urlFor(s.open), { waitUntil: 'domcontentloaded' })
              .catch((e: unknown) => {
                throw new Error(`Could not open ${s.open}: ${firstLine(e)}`)
              })
        } finally {
          await once?.dispose()
        }
        await this.guard('Opening the page')
      }
      this.scrolls = false
      for (const [i, a] of (s.do ?? []).entries()) {
        if (typeof a === 'string' || !('wait' in a)) {
          this.scrolls = isScroll(a)
          if (this.scrolls) await this.p.evaluate(noteScroll)
        }
        await this.act(a, i + 1)
        await this.guard(`Action ${i + 1}`)
      }
      // `status` is the runner's, checked on the capture.
      for (const [i, e] of (s.expect ?? []).entries())
        if (!('status' in e)) await this.check(e, i + 1, s.capture !== false)
      return { ok: true, ms: Date.now() - started, url: this.p.url() }
    } catch (e) {
      // `capture: false` (spec 6.4): nothing the page shows is kept, so the error is its first line
      // only (a locator's call log can quote the page) and the page's console is left out.
      const kept = s.capture !== false
      return {
        ok: false,
        error: kept ? (e instanceof Error ? e.message : String(e)) : firstLine(e),
        ms: Date.now() - started,
        url: this.page?.url() ?? '',
        ...(kept ? { log: [...this.console] } : {}),
      }
    }
  }

  /**
   * After every action: a password field the page focused itself (an `autoFocus`, a script)
   * loses the focus at once, and the step fails naming it. Trazo never focuses one.
   */
  private async guard(what: string): Promise<void> {
    const focused = await this.p.evaluate(blurPassword)
    if (focused)
      throw new Error(
        `${what}: the page gave the focus to ${focused}, a password field; Trazo took it away. Remove the page's autofocus on it.`,
      )
  }

  private async act(a: Action, n: number): Promise<void> {
    const page = this.p
    const fail = (what: string) => (e: unknown) => {
      throw new Error(`Action ${n}, ${what}: ${firstLine(e)}${whyNot(e)}`)
    }
    if (a === 'back' || 'back' in a) {
      await page.goBack().catch(fail('back'))
    } else if ('tap' in a || 'click' in a) {
      const sel = 'tap' in a ? a.tap : a.click
      const loc = await locate(page, sel, LISTED_GRACE_MS)
      if (await loc.evaluate(isPassword).catch(fail(`tap ${label(sel)}`)))
        throw new Error(`Action ${n}: Trazo never taps a password field; type into it.`)
      await clickAgain(loc, DEFAULT_TIMEOUT).catch(fail(`tap ${label(sel)}`))
    } else if ('longPress' in a) {
      // No long-press method: the button is held down (`HOLD_MS`, or the flow's `hold`).
      const { on, hold = HOLD_MS } = held(a.longPress)
      const what = `long press ${label(on)}`
      const loc = await locate(page, on, LISTED_GRACE_MS)
      if (await loc.evaluate(isPassword).catch(fail(what)))
        throw new Error(`Action ${n}: Trazo never taps a password field; type into it.`)
      await clickAgain(loc, DEFAULT_TIMEOUT, hold).catch(fail(what))
    } else if ('swipe' in a) {
      // From the element's center, or the viewport's for a bare direction, to Maestro's end point.
      const on = typeof a.swipe === 'object' ? a.swipe.on : undefined
      const direction = typeof a.swipe === 'object' ? a.swipe.direction : a.swipe
      const what = `swipe ${direction}${on === undefined ? '' : ` on ${label(on)}`}`
      // A bare swipe up or down is how a phone scrolls. On a page a mouse drag scrolls nothing (it selects text and
      // still returns), so it is the wheel there: a swipe up moves the page down, as a finger does.
      if (on === undefined && (direction === 'up' || direction === 'down')) {
        await page.mouse.move(this.viewport.width / 2, this.viewport.height / 2)
        await page.mouse.wheel(0, (direction === 'up' ? 0.8 : -0.8) * this.viewport.height)
        return
      }
      let from = { x: this.viewport.width / 2, y: this.viewport.height / 2 }
      if (on !== undefined) {
        const loc = await locate(page, on, LISTED_GRACE_MS)
        await loc.scrollIntoViewIfNeeded().catch(fail(what))
        const box = await loc.boundingBox().catch(fail(what))
        if (!box) throw new Error(`Action ${n}, ${what}: the element has no box on the page.`)
        from = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      }
      const to = swipeEnd(from, direction, this.viewport)
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(to.x, to.y, { steps: SWIPE_STEPS })
      await page.mouse.up()
      // A mouse drag over text selects it, and the selection would show in the capture: a finger's swipe selects
      // nothing (seen on the first web run of a reply swipe, 2026-12-10).
      await page.evaluate(() => window.getSelection()?.removeAllRanges())
    } else if ('type' in a) {
      const loc = await locate(page, a.type.into, LISTED_GRACE_MS)
      const what = `type into ${label(a.type.into)}`
      // A password field gets its value set, never the focus; any other field is filled.
      if (!(await loc.evaluate(typeSecret, a.type.text).catch(fail(what))))
        await loc.fill(a.type.text).catch(fail(what))
    } else if ('scroll' in a) {
      if (typeof a.scroll === 'object') {
        const to = a.scroll.to
        await (
          await locate(page, to, LISTED_GRACE_MS)
        )
          .scrollIntoViewIfNeeded()
          .catch(fail(`scroll to ${label(to)}`))
      } else {
        await page.mouse.move(this.viewport.width / 2, this.viewport.height / 2)
        await page.mouse.wheel(0, (a.scroll === 'down' ? 0.8 : -0.8) * this.viewport.height)
      }
    } else if ('upload' in a) {
      const file = uploadPath(this.opts.configDir, a.upload.file)
      if (!existsSync(file)) throw new Error(`Action ${n}: ${missingUpload(a.upload.file, file)}`)
      const into = await locate(page, a.upload.into, LISTED_GRACE_MS)
      if (await into.evaluate(isPassword).catch(fail(`upload into ${label(a.upload.into)}`)))
        throw new Error(`Action ${n}: Trazo never taps a password field; type into it.`)
      await Promise.all([
        page.waitForEvent('filechooser').then((c) => c.setFiles(file)),
        into.click(),
      ]).catch(fail(`upload into ${label(a.upload.into)}`))
    } else if ('drop' in a) {
      const { on, file: given } = a.drop
      const what = `drop ${given} on ${label(on)}`
      const file = uploadPath(this.opts.configDir, given)
      if (!existsSync(file)) throw new Error(`Action ${n}: ${missingUpload(given, file, 'drop')}`)
      const loc = await locate(page, on, LISTED_GRACE_MS)
      await loc.scrollIntoViewIfNeeded().catch(fail(what))
      const box = await loc.boundingBox().catch(fail(what))
      if (!box) throw new Error(`Action ${n}, ${what}: the element has no box on the page.`)
      const target = await loc.elementHandle().catch(fail(what))
      // Never put in the document (drop.ts): the page sees the drag's events only.
      const input = await page.evaluateHandle(() => {
        const el = document.createElement('input')
        el.type = 'file'
        return el
      })
      try {
        await input.setInputFiles(file).catch(fail(what))
        const why = await page.evaluate(dropFiles, {
          input,
          on: target,
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
        })
        if (why) throw new Error(`Action ${n}, ${what}: ${why}.`)
      } finally {
        await input.dispose()
        await target.dispose()
      }
    } else if ('restart' in a) {
      // A cold start that keeps the app's data: the page closes and a new one opens at the start.
      const fresh = await this.newPage()
      await fresh.goto(this.base).catch(fail('restart'))
    } else if ('link' in a) {
      // The app closed, then its link opens it: a new page at the path.
      const fresh = await this.newPage()
      await fresh
        .goto(this.urlFor(a.link.path), { waitUntil: 'domcontentloaded' })
        .catch(fail(`link ${a.link.path}`))
    } else if ('wait' in a) {
      const w = a.wait
      if ('ms' in w) await page.waitForTimeout(w.ms)
      else
        await (
          await locate(page, w.for)
        )
          .waitFor({ state: 'visible', timeout: w.timeout ?? DEFAULT_TIMEOUT })
          .catch(fail(`wait for ${label(w.for)}`))
    } else {
      throw new Error(`Action ${n}: \`${Object.keys(a)[0]}\` is not supported on the web.`)
    }
  }

  /** `kept`: the error may quote what the page shows (not with `capture: false`). */
  private async check(e: ScreenExpect, n: number, kept = true): Promise<void> {
    const timeout = e.timeout ?? DEFAULT_TIMEOUT
    const seconds = `${timeout / 1000} s`
    if ('visible' in e) {
      const loc = await locate(this.p, e.visible)
      await loc.waitFor({ state: 'visible', timeout }).catch(() => {
        throw new Error(`Expect ${n}: ${label(e.visible)} is not visible after ${seconds}.`)
      })
    } else if ('notVisible' in e) {
      await either(this.p, e.notVisible)
        .waitFor({ state: 'hidden', timeout })
        .catch(() => {
          throw new Error(`Expect ${n}: ${label(e.notVisible)} is still visible after ${seconds}.`)
        })
    } else {
      const until = Date.now() + timeout
      let got = ''
      for (;;) {
        got = await this.read(e.text.of, 1000, 0).catch(() => '')
        if (got === e.text.equals) return
        if (Date.now() > until) break
        await new Promise((r) => setTimeout(r, 250))
      }
      throw new Error(
        kept
          ? `Expect ${n}: ${label(e.text.of)} reads "${got}", not "${e.text.equals}".`
          : `Expect ${n}: ${label(e.text.of)} does not read "${e.text.equals}" (what it reads is not kept: capture: false).`,
      )
    }
  }

  async screenshot(): Promise<Uint8Array> {
    // The still-screen wait reads the tree, and a fade (React Native Reanimated's entering
    // animations are CSS animations on the web) leaves the tree as it is: CSS animations and
    // transitions are run to their end first, an endless one back to its start.
    return await this.p.screenshot({ type: 'png', animations: 'disabled' })
  }

  async tree(): Promise<ElementNode> {
    return await domTree(this.p)
  }

  async scrolled(): Promise<boolean> {
    return this.scrolls && (await this.p.evaluate(() => 'trazoScrolled' in window))
  }

  /** The address now: a client-side navigation a tap started has landed once the screen settled. */
  url(): string {
    return this.p.url()
  }

  async read(
    selector: Selector,
    timeout = DEFAULT_TIMEOUT,
    grace = LISTED_GRACE_MS,
  ): Promise<string> {
    const loc: Locator = await locate(this.p, selector, grace)
    await loc.waitFor({ state: 'visible', timeout }).catch(() => {
      throw new Error(`${label(selector)} is not on the page, so it cannot be read.`)
    })
    return await loc.evaluate((el) => {
      const raw =
        el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
          ? el.value
          : // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what a person reads.
            (el as HTMLElement).innerText
      return (raw ?? '').replace(/\s+/g, ' ').trim()
    })
  }

  replay(flows: ResolvedStep[][]): { file: string; content: string } | undefined {
    if (flows.every((f) => f.length === 0)) return undefined
    return {
      file: `replay-${this.target.name}.mjs`,
      content: replayScript(flows, {
        target: this.target.name,
        base: this.base,
        viewport: this.viewport,
        mobile: this.mobile,
        configDir: this.opts.configDir,
        reducedMotion: this.opts.speed?.animations === 'off',
        permissions: this.launches,
      }),
    }
  }

  async stop(): Promise<void> {
    const context = this.context
    this.context = undefined
    this.page = undefined
    await context?.close()
    await this.onStop()
  }
}

/** `data:`, `blob:` and `about:` reach no host; any other URL passes only to a listed host. */
export function passes(url: URL, allow: Set<string>): boolean {
  if (url.protocol === 'data:' || url.protocol === 'blob:' || url.protocol === 'about:') return true
  return allow.has(url.hostname.toLowerCase())
}

/** `${name}` in every string of the step, from `values`; unknown names stay as they are. */
function fill<T>(value: T, values: Record<string, string>): T {
  if (typeof value === 'string') {
    return value.replace(
      /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g,
      (m, name: string) => values[name] ?? m,
    ) as T
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, values)) as T
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, values)])) as T
  }
  return value
}

function firstLine(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e)
  const line = (text.split('\n')[0] ?? '').replace(/^\w+\.\w+: /, '').trim()
  return `${line.replace(/\.$/, '')}.`
}

/**
 * Why Playwright could not act, from its call log: the element that covers the one to tap («…
 * intercepts pointer events»), or that it was not visible, stable or enabled. On the lines after the
 * first, so a step with `capture: false` keeps only the first (the covering element can quote the
 * page). Empty when the log says none of that.
 */
export function whyNot(e: unknown): string {
  const lines = (e instanceof Error ? e.message : String(e)).split('\n')
  const start = lines.findIndex((l) => /call log/i.test(l))
  if (start < 0) return ''
  const telling = lines
    .slice(start + 1)
    .map((l) => l.trim().replace(/^- /, ''))
    .filter((l) =>
      /intercepts pointer events|is not visible|is not stable|is not enabled|is inert|outside of the viewport|not attached/i.test(
        l,
      ),
    )
  const last = [...new Set(telling)].slice(-2)
  return last.length > 0 ? `\n${last.map((l) => `  ${l.slice(0, 300)}`).join('\n')}` : ''
}
