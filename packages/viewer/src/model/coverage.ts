// Coverage (spec 6.9): the routes an app lists, and which of them the runs reached. Read from an
// Expo Router `app/` folder; other readers can come later.

import { readdirSync } from 'node:fs'
import { join } from 'node:path'

// A platform file (`home.web.tsx`, `index.native.tsx`) serves the same route as the plain one.
const PAGE = /(\.(web|ios|android|native))?\.(tsx|ts|jsx|js)$/

/**
 * A route file's path under `app/` as the route it serves: groups such as `(tabs)` dropped,
 * `index` dropped, `[id]` kept as a parameter, a platform suffix (`.web`, `.ios`) dropped.
 * `undefined` for a file that is no screen: a `_layout`, a `+` file such as `+not-found` or
 * `+html`, or an API route (`hello+api.ts`).
 */
export function routeOf(file: string): string | undefined {
  const parts = file.replace(PAGE, '').split('/').filter(Boolean)
  const last = parts.at(-1)
  if (last === undefined || last.startsWith('_') || last.startsWith('+') || last.endsWith('+api'))
    return undefined
  const segments = parts.filter((p) => !/^\(.*\)$/.test(p))
  if (segments.at(-1) === 'index') segments.pop()
  return `/${segments.join('/')}`
}

/** Every route in an Expo Router `app/` folder, sorted. A folder that cannot be read lists none. */
export function expoRouterRoutes(dir: string): string[] {
  const out = new Set<string>()
  const walk = (rel: string) => {
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(join(dir, rel), { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const path = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(path)
      else if (PAGE.test(e.name) && !e.name.endsWith('.d.ts')) {
        const route = routeOf(path)
        if (route !== undefined) out.add(route)
      }
    }
  }
  walk('')
  return [...out].sort()
}

/**
 * Whether a path (a URL's path, or a step's `route:`) is this route. `[id]` matches one segment,
 * `[...rest]` one or more; every other segment must be equal. The query string and fragment are
 * left out. The route may also be written as a route file's path (`(tabs)/requests/[id]`).
 */
export function routeMatches(route: string, path: string): boolean {
  const r = (routeOf(route.startsWith('/') ? route.slice(1) || 'index' : route) ?? route)
    .split('/')
    .filter(Boolean)
  const p = (path.split(/[?#]/)[0] ?? '').split('/').filter(Boolean)
  for (let i = 0; i < r.length; i++) {
    const seg = r[i] as string
    if (/^\[\.\.\..+\]$/.test(seg)) return p.length > i
    if (i >= p.length) return false
    if (/^\[.+\]$/.test(seg)) continue
    if (seg !== p[i]) return false
  }
  return p.length === r.length
}

/** A step's URL as a path under the app's web build: `http://host/web/a/b?x` → `/a/b?x`. */
export function pathUnder(url: string, base: string | undefined): string {
  const b = base?.replace(/\/+$/, '')
  if (b && url.startsWith(b)) return url.slice(b.length) || '/'
  try {
    const u = new URL(url)
    return `${u.pathname}${u.search}`
  } catch {
    return url
  }
}
