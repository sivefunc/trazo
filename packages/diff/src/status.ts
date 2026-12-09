// Which captures the diff compares (spec 6.5): a `loading` or `error` capture shows a moment, not
// the design, so it is never a baseline and is not diffed as a design change. It is reported as
// what it is.

/** Whether a capture with this status can be a baseline and be diffed. */
export function isBaseline(status: string | null | undefined): boolean {
  return status !== 'loading' && status !== 'error'
}
