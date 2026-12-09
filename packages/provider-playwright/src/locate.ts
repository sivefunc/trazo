// Selectors to Playwright locators. Every locator matches visible elements only: Expo Router
// keeps earlier stack screens mounted and hidden on the web build, so one testID can exist
// several times.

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

export function byId(page: Page, id: string): Locator {
  return page.getByTestId(id).filter({ visible: true }).first()
}

export function byText(page: Page, text: string): Locator {
  return page.getByText(textPattern(text)).filter({ visible: true }).first()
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
  return page
    .getByTestId(selector.id)
    .or(page.getByText(textPattern(selector.text)))
    .filter({ visible: true })
    .first()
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

/** In the page: true when the element, or the control of a `<label>`, is an `<input type="password">`. */
export function isPassword(el: Element): boolean {
  const input = el instanceof HTMLLabelElement ? el.control : el
  return input instanceof HTMLInputElement && input.type === 'password'
}

/**
 * In the page: when the element (or a label's control) is a password field, sets its value as
 * typing would, with no focus, and answers true; any other element is left alone (false). The
 * native setter goes around React's value tracking; `input` and `change` tell the page.
 */
export function typeSecret(el: Element, text: string): boolean {
  const input = el instanceof HTMLLabelElement ? el.control : el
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

/** In the page: writes the pairs into the page's localStorage. */
export function writeStorage(pairs: Record<string, string>): void {
  for (const [key, value] of Object.entries(pairs)) localStorage.setItem(key, value)
}
