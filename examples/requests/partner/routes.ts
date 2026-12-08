// The partner site: a partner office checks in the day's appointments. Mounted at /partner by the
// API's server. A partner login's name is its office id. "Today" is the test clock's day (UTC).

import {
  dialog,
  esc,
  notFound,
  ok,
  page,
  type Reply,
  redirect,
  type SiteRequest,
  sessionName,
  startSession,
  when,
} from '../api/src/html.ts'
import { label, markAttended } from '../api/src/statuses.ts'
import { now, officeName, type Request, store } from '../api/src/store.ts'

export function partner({ method, path, query, form, cookies }: SiteRequest): Reply {
  if (path === '/login') {
    if (method === 'GET') return ok(loginScreen(query.has('error')))
    const account = store.partners.find(
      (a) => a.name === form.get('name') && a.pin === form.get('pin'),
    )
    if (!account) return redirect('/partner/login?error=1')
    return redirect('/partner/today', startSession('partner', account.name))
  }
  const office = sessionName('partner', cookies)
  if (!office) return redirect('/partner/login')

  if (path === '/') return redirect('/partner/today')
  if (method === 'GET' && path === '/today') return ok(todayScreen(office))

  const match = path.match(/^\/appointments\/(\d+)(\/attended)?$/)
  const request = match ? store.requests.get(Number(match[1])) : undefined
  // An office sees only its own appointments.
  if (!request || request.officeId !== office) return notFound()
  const here = `/partner/appointments/${request.id}`

  if (method === 'GET' && !match?.[2]) return ok(appointmentScreen(request, query.get('modal')))
  if (method === 'POST' && match?.[2]) {
    markAttended(request)
    return redirect(here)
  }
  return notFound()
}

// pa-login
function loginScreen(error: boolean): string {
  return page(
    'Partner offices',
    `<h1>Partner offices</h1>
<form method="post" action="/partner/login">
<label>Office <input type="text" name="name" autocomplete="off" data-testid="pa-login-name"></label>
<label>PIN <input type="text" inputmode="numeric" name="pin" autocomplete="off" data-testid="pa-login-pin"></label>
${error ? '<p>Wrong name or PIN</p>' : ''}
<button type="submit" data-testid="pa-login-submit">Log in</button>
</form>`,
  )
}

// pa-today
function todayScreen(office: string): string {
  const today = now().slice(0, 10)
  const rows = [...store.requests.values()]
    .filter((r) => r.officeId === office && r.appointmentAt?.slice(0, 10) === today)
    .map((r) => {
      const href = `/partner/appointments/${r.id}`
      const person = store.people.get(r.personId)
      return `<tr data-testid="pa-row-${r.id}">
<td><a href="${href}">${r.appointmentAt?.slice(11, 16)}</a></td>
<td><a href="${href}">${esc(person?.name ?? '')}</a></td>
<td><a href="${href}">#${r.id} · ${esc(r.category)}</a></td>
<td><a href="${href}">${label(r.status)}</a></td>
</tr>`
    })
    .join('\n')
  return page(
    "Today's appointments",
    `<h1>Today's appointments</h1>
<p>${esc(officeName(office))} · ${today}</p>
${
  rows
    ? `<table>
<tr><th>Time</th><th>Person</th><th>Request</th><th>Status</th></tr>
${rows}
</table>`
    : '<p data-testid="pa-empty">No appointments today</p>'
}`,
  )
}

// pa-appointment, and its modal pa-attended
function appointmentScreen(request: Request, modal: string | null): string {
  const here = `/partner/appointments/${request.id}`
  const person = store.people.get(request.personId)
  let body = `<p><a href="/partner/today">Today's appointments</a></p>
<h1>Appointment</h1>
<p>Time: <strong data-testid="pa-time">${when(request.appointmentAt ?? '')}</strong></p>
<div data-testid="pa-summary">
<p>Request #${request.id} · ${esc(request.category)} · ${label(request.status)}</p>
<p>Person: ${esc(person?.name ?? '')}${person?.otherName ? `, on behalf of ${esc(person.otherName)}` : ''}</p>
<p>${esc(request.details)}</p>
</div>
${request.status === 'scheduled' ? `<p><a class="button" href="${here}?modal=attended" data-testid="pa-mark-attended">Mark as attended</a></p>` : ''}`

  if (modal === 'attended') {
    body += dialog(
      'Mark as attended',
      `<p>The person came to the appointment.</p>
<form method="post" action="${here}/attended">
<button type="submit" data-testid="pa-attended-confirm">Mark as attended</button>
</form>`,
      here,
    )
  }
  return page('Appointment', body)
}
