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
