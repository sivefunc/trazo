// The web element tree: a walk over the DOM in the page, not Playwright's ARIA snapshot,
// because the ARIA snapshot does not carry `data-testid` and the ids must match the phone
// trees. Visible elements only.

import { collapse, type ElementNode } from '@trazo/provider-api'
import type { Page } from 'playwright'

export async function domTree(page: Page): Promise<ElementNode> {
  const raw = await page.evaluate(walkDocument)
  const root = collapse(raw ?? { role: 'group', children: [] })
  // The root is the viewport, so tree units map to screenshot pixels by the viewport's width
  // (collapsing can leave a site's centered column as the root).
  const size = page.viewportSize()
  return size ? { role: 'group', bounds: [0, 0, size.width, size.height], children: [root] } : root
}

// Runs in the page: it must not use anything from outside its own body.
function walkDocument(): ElementNode | null {
  const squash = (s: string) => s.replace(/\s+/g, ' ').trim()
  const roleOf = (el: Element): string => {
    const role = el.getAttribute('role')
    if (role) return role
    const tag = el.tagName.toLowerCase()
    if (tag === 'button') return 'button'
    if (tag === 'a') return 'link'
    if (tag === 'textarea' || tag === 'select') return 'textbox'
    if (tag === 'input') {
      const type = (el as HTMLInputElement).type
      if (type === 'checkbox') return 'checkbox'
      if (type === 'radio') return 'radio'
      if (type === 'submit' || type === 'button') return 'button'
      return 'textbox'
    }
    if (tag === 'img' || tag === 'svg') return 'image'
    if (/^h[1-6]$/.test(tag)) return 'heading'
    if (tag === 'dialog') return 'dialog'
    return 'group'
  }
  const walk = (el: Element): ElementNode | null => {
    // `display: contents` draws no box of its own, so `checkVisibility` calls it hidden; its
    // children are laid out in its place (React Native for Web wraps whole apps in one). Walk
    // through it, without bounds; each child checks its own visibility. Opacity 0 (its own or an
    // ancestor's) is hidden too: a label that fades out stays in the page. Not for a form field: a
    // transparent field over boxes drawn apart is where a person types a PIN. The iOS trees of
    // a full app (spec 5.4) had neither the faded label nor that field.
    const box = getComputedStyle(el).display !== 'contents'
    const field =
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    if (box && !el.checkVisibility({ visibilityProperty: true, opacityProperty: !field }))
      return null
    const node: ElementNode = { role: roleOf(el), children: [] }
    const id = el.getAttribute('data-testid')
    if (id) node.id = id
    if (box) {
      const r = el.getBoundingClientRect()
      // Beside the window (a pager's other pages): nobody sees it, as `onScreen` in locate.ts.
      // Above or below it is kept: scrolling brings it in.
      if ((r.width > 0 && r.right <= 0) || r.left >= window.innerWidth) return null
      node.bounds = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]
    }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const text = squash(el.value || el.placeholder || '')
      if (text && el.type !== 'checkbox' && el.type !== 'radio') node.text = text
      return node
    }
    if (el.tagName === 'svg') return node
    if (el.children.length === 0) {
      // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what a person reads.
      const text = squash((el as HTMLElement).innerText ?? el.textContent ?? '')
      if (text) node.text = text
      return node
    }
    // Mixed content: direct text keeps its place among the element children.
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = squash(child.textContent ?? '')
        if (text) node.children.push({ role: 'text', text, children: [] })
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const sub = walk(child as Element)
        if (sub) node.children.push(sub)
      }
    }
    return node
  }
  return document.body ? walk(document.body) : null
}
