// Gestures with the mouse (spec 6.2): a long press and a swipe. Playwright has no long-press
// method and no swipe, so both are mouse moves a gesture handler can follow.

import type { Action } from '@trazo/format'

/** How long a long press holds the button: over the usual 500 ms of a long-press handler. */
export const HOLD_MS = 1000

/** Mouse moves between a swipe's start and end, so a pan recognizer sees it go. */
export const SWIPE_STEPS = 12

/**
 * Where a swipe ends, from where it starts: at 90 % (right, down) or 10 % (left, up) of the
 * viewport, as Maestro's element swipe does on a phone. Self-contained: the replay script writes
 * its source.
 */
export function swipeEnd(
  from: { x: number; y: number },
  direction: 'left' | 'right' | 'up' | 'down',
  viewport: { width: number; height: number },
): { x: number; y: number } {
  if (direction === 'right') return { x: viewport.width * 0.9, y: from.y }
  if (direction === 'left') return { x: viewport.width * 0.1, y: from.y }
  if (direction === 'down') return { x: from.x, y: viewport.height * 0.9 }
  return { x: from.x, y: viewport.height * 0.1 }
}

/** A scroll, or the bare swipe up or down that is one on a page. */
export function isScroll(a: Action): boolean {
  if (typeof a === 'string') return false
  return 'scroll' in a || ('swipe' in a && (a.swipe === 'up' || a.swipe === 'down'))
}

/**
 * In the page: notes on `window` that something scrolled from now on, the page or a list in it. The browser
 * says so only when it moved, and says nothing of what moves by itself (a spinner, a ticker): those are drawn
 * elsewhere, not scrolled.
 */
export function noteScroll(): void {
  const page = window as { trazoScrolled?: true }
  delete page.trazoScrolled
  const note = () => {
    page.trazoScrolled = true
  }
  window.addEventListener('scroll', note, { capture: true, once: true, passive: true })
}
