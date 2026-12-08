// What both sites share: the page frame, the modal, escaping, one stylesheet, and the shape of a
// site's answer. The sites are server-rendered HTML with no client JavaScript: a modal is its own
// URL (`?modal=name`) and every form posts, then redirects back (303).

import { randomUUID } from 'node:crypto'
import { store } from './store.ts'

/** One request to a site, already parsed by the server. `path` is relative to the site's root. */
export type SiteRequest = {
  method: string
  path: string
  query: URLSearchParams
  form: URLSearchParams
  cookies: Record<string, string>
}

export type Reply = { status: number; html?: string; location?: string; cookie?: string }

export function ok(html: string): Reply {
  return { status: 200, html }
}

export function redirect(location: string, cookie?: string): Reply {
  return cookie === undefined ? { status: 303, location } : { status: 303, location, cookie }
}

export function notFound(): Reply {
  return { status: 404, html: page('Not found', '<h1>Not found</h1>') }
}

export function esc(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** A test-clock time as people read it, in UTC so it never depends on the machine: "2026-03-04 10:00". */
export function when(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
}

export function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${stylesheet}</style>
</head>
<body>
${body}
</body>
</html>`
}

/** An open modal over the page. `closeHref` is the page without `?modal=`. */
export function dialog(title: string, body: string, closeHref: string): string {
  return `<div class="overlay"></div>
<dialog open>
<h2>${esc(title)}</h2>
${body}
<p><a href="${esc(closeHref)}">Cancel</a></p>
</dialog>`
}

const stylesheet = `
body { font-family: system-ui, sans-serif; margin: 0 auto; max-width: 960px; padding: 24px; color: #1a1a1a; }
h1 { font-size: 24px; }
a { color: #1d4ed8; }
nav a { margin-right: 16px; }
nav a.current { font-weight: bold; color: #1a1a1a; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 0; border-bottom: 1px solid #ddd; }
th { padding: 8px; }
td a { display: block; padding: 8px; color: inherit; text-decoration: none; }
tr:hover td { background: #f3f4f6; }
label { display: block; margin: 8px 0; }
input[type=text], textarea { font: inherit; padding: 8px; width: 100%; max-width: 360px; box-sizing: border-box; }
.button, button { display: inline-block; font: inherit; padding: 8px 16px; margin: 4px 8px 4px 0; border: 1px solid #1d4ed8; border-radius: 6px; background: #1d4ed8; color: #fff; text-decoration: none; cursor: pointer; }
.button.secondary { background: #fff; color: #1d4ed8; }
.chat p { margin: 4px 0; }
.chat .system { color: #666; font-style: italic; }
.photos img { width: 160px; height: 120px; object-fit: cover; margin-right: 8px; border: 1px solid #ddd; }
.overlay { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.4); }
dialog { position: fixed; top: 15%; border: 0; border-radius: 8px; padding: 24px; width: min(420px, 90vw); box-sizing: border-box; }
`

// Site logins. Logging in sets an HttpOnly cookie that holds a random session id.

export function startSession(site: 'backoffice' | 'partner', name: string): string {
  const id = randomUUID()
  store.sessions.set(id, { site, name })
  return `${site}_session=${id}; HttpOnly; Path=/${site}; SameSite=Lax`
}

/** The logged-in account's name, or undefined. */
export function sessionName(
  site: 'backoffice' | 'partner',
  cookies: Record<string, string>,
): string | undefined {
  const session = store.sessions.get(cookies[`${site}_session`] ?? '')
  return session?.site === site ? session.name : undefined
}
