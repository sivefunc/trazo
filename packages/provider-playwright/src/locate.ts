// Selectors to Playwright locators. Every locator matches visible elements only: Expo Router
// keeps earlier stack screens mounted and hidden on the web build, so one testID can exist
// several times. And only elements on the screen across, not inert, and not under
// another screen while a twin with the same id is on top (`onScreen`).

import type { Selector } from '@trazo/format'
import type { Locator, Page } from 'playwright'

/** Escapes the characters that mean something in a regular expression. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}

/** The whole text, ignoring case, taken literally. */
export function textPattern(text: string): RegExp {
  return new RegExp(`^${escapeRegExp(text)}$`, 'i')
}

/** The selector engine that keeps the elements a person can see across the window (`onScreen`). */
export const ON_SCREEN = 'trazo-on-screen'

/**
 * In the page, as a Playwright selector engine: the elements under `root` that overlap the window
 * across. A pager or a carousel keeps its other pages mounted beside the screen (a form with one
 * question per page): Playwright calls their buttons visible, but nobody sees them, and the first
 * match was the button of a page already left behind. Above or below the window still counts: a
 * click scrolls the element in.
 *
 * Not inside an `[inert]`: nothing reaches it, and a navigator marks so the screens it keeps
 * mounted out of use. A visited tab stays laid out under the one shown, at the same place and with
 * the same test ids; Playwright calls it visible, and a tap right after the tab changed latched on
 * to its row (the shown tab's had not appeared yet) and retried it until the step timed out
 * (2026-12-12, two panes of one list in two tabs).
 *
 * And of the elements that share one test id, not one under another screen while a twin is on top
 * (a hidden screen that is not inert): an element is on top when the page's hit test at its middle
 * lands on it or inside it, and it is dropped only when it is not and one of its twins is. A middle
 * beside the window is not on top (a screen kept mounted half out at the left: two drop zones, the
 * first one's middle at -120 px); above or below it says nothing (a click scrolls). An element with
 * no twin stays.
 * Self-contained: the replay file writes its source.
 */
export function onScreen() {
  const across = (el: Element) => {
    const r = el.getBoundingClientRect()
    return !(r.width > 0 && r.right <= 0) && r.left < window.innerWidth
  }
  const inert = (el: Element) => el.closest('[inert]') !== null
  /** false when the middle is beside the window, undefined above or below it (a click scrolls). */
  const onTop = (el: Element) => {
    const r = el.getBoundingClientRect()
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    if (r.width === 0 || r.height === 0) return undefined
    if (x < 0 || x >= window.innerWidth) return false
    if (y < 0 || y >= window.innerHeight) return undefined
    const hit = document.elementFromPoint(x, y)
    return hit !== null && (hit === el || el.contains(hit))
  }
  const under = () => {
    const twins = new Map<string, Element[]>()
    for (const el of document.querySelectorAll('[data-testid]')) {
      if (inert(el)) continue
      const id = el.getAttribute('data-testid') ?? ''
      twins.set(id, [...(twins.get(id) ?? []), el])
    }
    const out = new Set<Element>()
    for (const same of twins.values()) {
      if (same.length < 2) continue
      const top = same.map(onTop)
      if (!top.includes(true)) continue
      same.forEach((el, i) => {
        if (top[i] === false) out.add(el)
      })
    }
    return out
  }
  const all = (root: Element | Document) => {
    const drop = under()
    return [...root.querySelectorAll('*')].filter((el) => across(el) && !inert(el) && !drop.has(el))
  }
  return {
    query: (root: Element | Document) => all(root)[0] ?? null,
    queryAll: all,
  }
}

/** Only what a person can see: visible to Playwright and on the screen across (`onScreen`). */
function seen(page: Page, locator: Locator): Locator {
  return locator
    .and(page.locator(`${ON_SCREEN}=*`))
    .filter({ visible: true })
    .first()
}

export function byId(page: Page, id: string): Locator {
  return seen(page, page.getByTestId(id))
}

export function byText(page: Page, text: string): Locator {
  return seen(page, page.getByText(textPattern(text)))
}

/**
 * In the page: true when `el` takes no pointer itself and the page's hit test at its middle lands on
 * an element that holds it, so a tap there presses the holder (a label in a pressable cell of an emoji
 * grid, 2026-12-12). Then the click goes through at the element's middle. Self-contained.
 */
export function toItsHolder(el: Element): boolean {
  if (getComputedStyle(el).pointerEvents !== 'none') return false
  const r = el.getBoundingClientRect()
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
  return hit !== null && hit !== el && hit.contains(el)
}

/** How long one try of a tap waits for the element it found before looking it up again, in ms. */
export const TAP_TRY_MS = 2000

/**
 * A click that looks its element up again, every `TAP_TRY_MS`, until `total` ms are gone. Playwright
 * keeps retrying the element it found first: a tab that changes marks the old tab inert, or covers
 * it, a moment after a tap found its row there, and the tap timed out on a row nobody can reach while
 * the new tab's sat beside it (2026-12-12). A try that ends with anything but a timeout throws at
 * once; the last timeout is thrown saying the whole wait. `hold`: the button is kept down so long.
 */
export async function clickAgain(locator: Locator, total: number, hold = 0): Promise<void> {
  const until = Date.now() + total
  for (;;) {
    const left = until - Date.now()
    const each = Math.min(left, TAP_TRY_MS + hold)
    try {
      // A text that takes no pointer (`pointer-events: none`, as a label inside a pressable on the web):
      // a finger on it presses what holds it, and Playwright would call that holder a cover and wait.
      const through = await locator.evaluate(toItsHolder, undefined, { timeout: Math.max(1, each) })
      await locator.click({ delay: hold, timeout: Math.max(1, each), ...(through ? { force: true } : {}) })
      return
    } catch (e) {
      const timedOut = e instanceof Error && e.name === 'TimeoutError'
      if (!timedOut) throw e
      if (until - Date.now() <= 0) {
        throw new Error(e.message.replace(/Timeout \d+ms exceeded/, `Timeout ${total}ms exceeded`))
      }
    }
  }
}

/** `{ id, text }`: the id if it shows up within 2 s, else the text. */
export async function locate(page: Page, selector: Selector): Promise<Locator> {
  if (typeof selector === 'string') return byText(page, selector)
  if (!('id' in selector)) return byText(page, selector.text)
  const id = byId(page, selector.id)
  if (selector.text === undefined) return id
  try {
    await id.waitFor({ state: 'visible', timeout: 2000 })
    return id
  } catch {
    return byText(page, selector.text)
  }
}

/** For "not visible": neither the id nor the text may show. */
export function either(page: Page, selector: Selector): Locator {
  if (typeof selector === 'string') return byText(page, selector)
  if (!('id' in selector)) return byText(page, selector.text)
  if (selector.text === undefined) return byId(page, selector.id)
  return seen(page, page.getByTestId(selector.id).or(page.getByText(textPattern(selector.text))))
}

export function label(selector: Selector): string {
  if (typeof selector === 'string') return `"${selector}"`
  return 'id' in selector ? `#${selector.id}` : `"${selector.text}"`
}

// In-page functions. Each is self-contained (no outside name), so the provider passes it to
// `evaluate` and the replay file writes its source: both run the same code. A focused password
// field turns on the operating system's secure input mode on some machines (also from headless
// Chromium), which can block the window manager; so Trazo never focuses, clicks or presses keys
// in one.

/**
 * In the page: true when the element resolves to an `<input type="password">`. It resolves as
 * Playwright's `fill` and a click do: a `<label>` gives its control, and an element that is not
 * itself a control gives the control of the `<label>` around it (a `<span>` inside the label).
 */
export function isPassword(el: Element): boolean {
  const controls =
    'a, input, textarea, button, select, option, optgroup, [role=link], [role=button], [role=checkbox], [role=radio]'
  const input =
    el instanceof HTMLLabelElement
      ? el.control
      : el.matches(controls) || (el instanceof HTMLElement && el.isContentEditable)
        ? el
        : (el.closest('label')?.control ?? el)
  return input instanceof HTMLInputElement && input.type === 'password'
}

/**
 * In the page: when the element resolves to a password field (as in isPassword), sets its value as
 * typing would, with no focus, and answers true; any other element is left alone (false). The
 * native setter goes around React's value tracking; `input` and `change` tell the page.
 */
export function typeSecret(el: Element, text: string): boolean {
  // The same resolution as isPassword (each in-page function stands alone: the replay file
  // writes its source).
  const controls =
    'a, input, textarea, button, select, option, optgroup, [role=link], [role=button], [role=checkbox], [role=radio]'
  const input =
    el instanceof HTMLLabelElement
      ? el.control
      : el.matches(controls) || (el instanceof HTMLElement && el.isContentEditable)
        ? el
        : (el.closest('label')?.control ?? el)
  if (!(input instanceof HTMLInputElement) || input.type !== 'password') return false
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}

/** In the page: when a password field has the focus, takes it away and names the field; else ''. */
export function blurPassword(): string {
  const el = document.activeElement
  if (!(el instanceof HTMLInputElement) || el.type !== 'password') return ''
  el.blur()
  return el.id || el.name || 'a password field'
}

/** In the page, as it starts (an init script): writes the pairs into its localStorage. Frames inside are left alone. */
export function writeStorage(pairs: Record<string, string>): void {
  if (window !== window.top) return
  for (const [key, value] of Object.entries(pairs)) localStorage.setItem(key, value)
}
