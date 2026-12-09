// Which captures the diff compares (spec 6.5): a `loading` or `error` capture shows a moment, not
// the design, and a `not-found` one (the deep-link guard's) likely a "does not exist" page, so
// none is ever a baseline or diffed as a design change. Each is reported as what it is.

/** Whether a capture with this status can be a baseline and be diffed. */
export function isBaseline(status: string | null | undefined): boolean {
  return status !== 'loading' && status !== 'error' && status !== 'not-found'
}
