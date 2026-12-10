// Gestures with the mouse (spec 6.2): a long press and a swipe. Playwright has no long-press
// method and no swipe, so both are mouse moves a gesture handler can follow.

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
