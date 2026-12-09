// What a capture shows (spec 6.5): `ok`, or the first status of the target's `statuses:` whose
// elements are on the screen. Checked on the element tree after the still-screen wait.

import type { CaptureStatus, MatchedStatus, Selector } from '@trazo/format'
import { type ElementNode, findBy } from '@trazo/provider-api'

/**
 * The first status, in the order the config lists them, with an element on the screen, and that
 * element; `ok` when none matches. `not-found` is never matched here: the deep-link guard sets it.
 */
export function statusOf(
  tree: ElementNode,
  statuses: Partial<Record<MatchedStatus, Selector[]>> | undefined,
): { status: CaptureStatus; by?: Selector } {
  for (const [status, matchers] of Object.entries(statuses ?? {}) as [MatchedStatus, Selector[]][])
    for (const m of matchers) if (findBy(tree, m)) return { status, by: m }
  return { status: 'ok' }
}
