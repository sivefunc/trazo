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

/** The selector engine that finds the texts of the tree that no element holds whole (`listedText`). */
export const LISTED_TEXT = 'trazo-listed-text'

/**
 * In the page, as a Playwright selector engine: the elements the tree (`tree.ts`) lists with a text,
 * ignoring case, that Playwright's text match does not find. Its body is `<kind>,<grace>,<text>`, the
 * text encoded (`listed`), and the kind one of:
 * - `piece`: a text of the element's own beside a child. A tab reads "Orders 3" with the 3 in a badge
 *   inside it, and the tree lists "Orders" and "3".
 *   Also a text with other spaces than the tree's plain ones: a no-break space, a new line and its indent.
 *   Playwright normalizes a page's spaces for a string, not for the regular expression of `textPattern`.
 * - `field`: an empty field, by the placeholder it shows (`:placeholder-shown`), as a phone gives a
 *   field's hint. Once something is typed nobody reads it, and it is no longer a match.
 * - `name`: a control that shows no text (a button that is an icon, a field), by the name the page gives it:
 *   `aria-labelledby`, else `aria-label`, else `title`. A phone finds its accessibility label the same way.
 *   One that shows a text is found by that alone. Not in the tree: it lists what shows.
 * - `holds`: `{ contains }`, the smallest elements whose rendered text has the piece in it. A piece split between
 *   two of them (a word in bold) is in the one that holds both.
 *
 * `grace`: how many ms they have to be there, looked for all along, before they are answered. A page
 * still loading can show its search box before the button that says the same, and a tap must not take
 * the box because it came first. A text nobody asked for in the last 1.5 s starts again (Playwright
 * looks every 0.5 s at most). Self-contained: the replay file writes its source.
 */
export function listedText() {
  const same = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()
  const hidden = '[aria-hidden="true"]'
  /** Whether a person reads something in it: not an icon font's glyph, nor what is kept from screen readers. */
  const shows = (el: Element) => {
    if (el.matches('input, textarea, select'))
      return el.matches('[type=submit], [type=button], [type=reset]')
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    while (texts.nextNode()) {
      const { data, parentElement } = texts.currentNode as Text
      if (
        /[^\s\p{Co}]/u.test(data) &&
        parentElement?.checkVisibility() &&
        !parentElement.closest(hidden)
      )
        return true
    }
    return false
  }
  const nameOf = (el: Element) => {
    const label = (el.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .map((id) => (id === '' ? null : document.getElementById(id)))
      .map((by) => by?.getAttribute('aria-label') ?? by?.textContent ?? '')
      .join(' ')
    return [label, el.getAttribute('aria-label') ?? '', el.getAttribute('title') ?? '']
      .map(same)
      .find((name) => name !== '')
  }
  const asked = new Map<string, { since: number; last: number }>()
  const all = (root: Element | Document, body: string) => {
    const [kind, grace, encoded = ''] = body.split(',')
    const text = same(decodeURIComponent(encoded))
    if (text === '') return []
    if (kind === 'holds') {
      const holds = (el: Element) => {
        // `display: contents` draws no box, so it reads as hidden, and what it holds shows.
        const box = getComputedStyle(el).display !== 'contents'
        if (box && !el.checkVisibility()) return false
        // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what a person reads.
        return same((el as HTMLElement).innerText ?? el.textContent ?? '').includes(text)
      }
      const smallest = (el: Element): Element[] => {
        const inside = [...el.children].filter(holds)
        return inside.length > 0 ? inside.flatMap(smallest) : [el]
      }
      const top = root instanceof Document ? root.body : root
      return holds(top) ? smallest(top) : []
    }
    const found =
      kind === 'name'
        ? [...root.querySelectorAll('[aria-labelledby], [aria-label], [title]')].filter(
            (el) => nameOf(el) === text && !el.closest(hidden) && !shows(el),
          )
        : kind === 'field'
          ? [...root.querySelectorAll(':placeholder-shown')].filter(
              (el) => same(el.getAttribute('placeholder') ?? '') === text,
            )
          : [...root.querySelectorAll('*')].filter((el) =>
              el.children.length === 0
                ? same(el.textContent ?? '') === text
                : [...el.childNodes].some(
                    (n) => n.nodeType === Node.TEXT_NODE && same(n.textContent ?? '') === text,
                  ),
            )
    if (Number(grace) === 0) return found
    if (found.length === 0) {
      asked.delete(body)
      return []
    }
    const now = performance.now()
    const before = asked.get(body)
    const since = before && now - before.last < 1500 ? before.since : now
    asked.set(body, { since, last: now })
    return now - since >= Number(grace) ? found : []
  }
  return {
    query: (root: Element | Document, body: string) => all(root, body)[0] ?? null,
    queryAll: all,
  }
}

/** Every match a person can see: visible to Playwright and on the screen across (`onScreen`). */
function shown(page: Page, locator: Locator): Locator {
  return locator.and(page.locator(`${ON_SCREEN}=*`)).filter({ visible: true })
}

/** Only what a person can see, and the first of it. */
function seen(page: Page, locator: Locator): Locator {
  return shown(page, locator).first()
}

export function byId(page: Page, id: string): Locator {
  return seen(page, page.getByTestId(id))
}

/** How long a tap waits for a text no element shows whole, in case one that does is still to come, in ms. */
export const LISTED_GRACE_MS = 1000

/** A selector of `listedText`, its text encoded: `>>` and quotes mean something in a selector string. Half an emoji cannot be encoded. */
export const listed = (kind: 'piece' | 'field' | 'name' | 'holds', grace: number, text: string) =>
  `${LISTED_TEXT}=${kind},${grace},${encodeURIComponent(text.replace(/\p{Surrogate}/gu, '\ufffd')).replaceAll("'", '%27')}`

/**
 * An element by its whole text; with none a person can see, by a piece the tree lists; with none
 * either, a field by its placeholder; and last, a control that shows no text by its name. With a search box that says "Search" above a button that says
 * "Search", the text is the button's, as it always was.
 */
function anyText(page: Page, text: string, grace: number): Locator {
  const whole = page.getByText(textPattern(text))
  const piece = page.locator(listed('piece', grace, text))
  const field = page.locator(listed('field', grace, text))
  const name = page.locator(listed('name', grace, text))
  // Those there at all, late or not: with none, nothing more is looked for (a page can be long).
  const pieceNow = page.locator(listed('piece', 0, text))
  const fieldNow = page.locator(listed('field', 0, text))
  const nameNow = page.locator(listed('name', 0, text))
  const noWhole = page
    .locator(':root')
    .filter({ has: pieceNow.or(fieldNow).or(nameNow) })
    .filter({ hasNot: shown(page, whole) })
  const noPiece = noWhole.filter({ hasNot: shown(page, pieceNow) })
  const noField = noPiece.filter({ hasNot: shown(page, fieldNow) })
  return whole.or(noWhole.locator(piece)).or(noPiece.locator(field)).or(noField.locator(name))
}

/** `grace`: for what acts on the element, which must be the right one; 0 to say only whether it shows. */
export function byText(page: Page, text: string, grace = 0): Locator {
  return seen(page, anyText(page, text, grace))
}

/** The smallest element that shows a text with the piece in it (`{ contains }`). */
export const byPiece = (page: Page, piece: string): Locator =>
  seen(page, page.locator(listed('holds', 0, piece)))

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
      await locator.click({
        delay: hold,
        timeout: Math.max(1, each),
        ...(through ? { force: true } : {}),
      })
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

/** `{ id, text }`: the id if it shows up within 2 s, else the text. `grace`: see `byText`. */
export async function locate(page: Page, selector: Selector, grace = 0): Promise<Locator> {
  if (typeof selector === 'string') return byText(page, selector, grace)
  if ('contains' in selector) return byPiece(page, selector.contains)
  if (!('id' in selector)) return byText(page, selector.text, grace)
  const id = byId(page, selector.id)
  if (selector.text === undefined) return id
  try {
    await id.waitFor({ state: 'visible', timeout: 2000 })
    return id
  } catch {
    return byText(page, selector.text, grace)
  }
}

/** For "not visible": neither the id nor the text may show. */
export function either(page: Page, selector: Selector): Locator {
  if (typeof selector === 'string') return byText(page, selector)
  if ('contains' in selector) return byPiece(page, selector.contains)
  if (!('id' in selector)) return byText(page, selector.text)
  if (selector.text === undefined) return byId(page, selector.id)
  return seen(page, page.getByTestId(selector.id).or(anyText(page, selector.text, 0)))
}

export function label(selector: Selector): string {
  if (typeof selector === 'string') return `"${selector}"`
  if ('contains' in selector) return `a text with "${selector.contains}"`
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
