// What a capture shows (spec 6.5): `ok`, or the first status of the target's `statuses:`, in a
// fixed order, whose elements are on the screen. Checked on the element tree after the still-screen wait.

import type { CaptureStatus, MatchedStatus, Selector } from '@trazo/format'
import { type ElementNode, findBy } from '@trazo/provider-api'

// When a screen shows two (a spinner over "No requests yet" while a list loads), the one that keeps
// the capture out of the baselines wins: error, then loading, then auth-wall, then empty-state.
const ORDER: MatchedStatus[] = ['error', 'loading', 'auth-wall', 'empty-state']

/**
 * The first status, in a fixed order (error, loading, auth-wall, empty-state; not the config's),
 * with an element on the screen, and that element; `ok` when none matches. `not-found` is never
 * matched here: the deep-link guard sets it.
 */
export function statusOf(
  tree: ElementNode,
  statuses: Partial<Record<MatchedStatus, Selector[]>> | undefined,
): { status: CaptureStatus; by?: Selector } {
  for (const status of ORDER)
    for (const m of statuses?.[status] ?? []) if (findBy(tree, m)) return { status, by: m }
  return { status: 'ok' }
}
