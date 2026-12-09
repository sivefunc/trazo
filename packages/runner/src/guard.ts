// The deep-link guard (spec 6.4): a page opened with an id can be a "not found" page that looks
// like any other. Opening the same route with an id that cannot exist tells: when both look the
// same, the real capture is marked `not-found` instead of being trusted.

const NUMBER = /^\d+$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const IMPOSSIBLE_NUMBER = '999999999'
export const IMPOSSIBLE_UUID = '00000000-0000-0000-0000-000000000000'

const impossible = (v: string) =>
  NUMBER.test(v) ? IMPOSSIBLE_NUMBER : UUID.test(v) ? IMPOSSIBLE_UUID : undefined
const shape = (v: string) => (NUMBER.test(v) ? ':n' : UUID.test(v) ? ':uuid' : v)

/**
 * The same path with every parameter given a value that cannot exist, and the route it is on
 * (`/requests/:n?tab=`), or undefined when the path has no parameter. A parameter is a path
 * segment or query value that is a number or a UUID. A plain query value (`?next=%2Fhome`,
 * `?tab=new`) is not one: a page that ignores it or falls back to a default would look the same
 * and be marked `not-found` wrongly.
 */
export function impossiblePath(path: string): { path: string; route: string } | undefined {
  const [rest, fragment] = splitOnce(path, '#')
  const [pathname, query] = splitOnce(rest, '?')
  const segments = pathname.split('/')
  const params = new URLSearchParams(query ?? '')
  const entries = [...params.entries()]
  const ids =
    segments.some((s) => impossible(s) !== undefined) ||
    entries.some(([, v]) => impossible(v) !== undefined)
  if (!ids) return undefined
  const out = segments.map((s) => impossible(s) ?? s).join('/')
  const q = entries.map(([k, v]) => [k, impossible(v) ?? v])
  const route = `${segments.map(shape).join('/')}${entries.length ? `?${entries.map(([k]) => `${k}=`).join('&')}` : ''}`
  const search = q.length ? `?${new URLSearchParams(q).toString()}` : ''
  return { path: `${out}${search}${fragment === undefined ? '' : `#${fragment}`}`, route }
}

function splitOnce(s: string, sep: string): [string, string | undefined] {
  const i = s.indexOf(sep)
  return i === -1 ? [s, undefined] : [s.slice(0, i), s.slice(i + 1)]
}
