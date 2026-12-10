// A flow's `permissions:` in a browser (spec 6.4): a browser context grants nothing unless asked,
// so only `allow` does anything, and only for the names a browser has.

import type { FlowPermissions, PermissionName } from '@trazo/format'

/** Playwright's name for each permission a browser has; the others have no web meaning. */
const BROWSER: Partial<Record<PermissionName, string>> = {
  camera: 'camera',
  microphone: 'microphone',
  location: 'geolocation',
  notifications: 'notifications',
}

/**
 * What `newContext({ permissions })` grants for a flow's permissions, and the names it skips: an
 * `allow` with no web meaning (`contacts`, `photos`, `calendar`). `deny` and `unset` are the
 * browser's default, nothing granted, so they are never skipped.
 */
export function browserPermissions(given: FlowPermissions = {}): {
  grant: string[]
  skipped: PermissionName[]
} {
  const grant: string[] = []
  const skipped: PermissionName[] = []
  for (const [name, value] of Object.entries(given) as [PermissionName, string][]) {
    if (value !== 'allow') continue
    const web = BROWSER[name]
    if (web === undefined) skipped.push(name)
    else grant.push(web)
  }
  return { grant, skipped }
}
