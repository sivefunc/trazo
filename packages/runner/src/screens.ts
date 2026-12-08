// The default screen name of a site step: the URL path under the site's base, with numeric parts
// as `:id`, keeping only the query keys that change what the page shows.

const KEPT = ['modal', 'tab']

export function siteScreen(url: string, base: string): string {
  const b = new URL(base)
  const u = new URL(url, `${b.origin}/`)
  const prefix = b.pathname.replace(/\/$/, '')
  let path = u.pathname
  if (prefix !== '' && (path === prefix || path.startsWith(`${prefix}/`)))
    path = path.slice(prefix.length)
  const name = path
    .split('/')
    .filter((p) => p !== '')
    .map((p) => (/^\d+$/.test(p) ? ':id' : p))
    .join('/')
  const query = [...u.searchParams]
    .filter(([k]) => KEPT.includes(k))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
  return `${name === '' ? 'index' : name}${query === '' ? '' : `?${query}`}`
}
