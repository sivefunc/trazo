// The back office: staff review requests. Mounted at /backoffice by the API's server.
// Each screen is one function that returns HTML; every form posts and redirects back (303).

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
import {
  approve,
  askInfo,
  assign,
  canMove,
  label,
  questions,
  reject,
  type Status,
} from '../api/src/statuses.ts'
import { now, offices, type Request, store } from '../api/src/store.ts'

/** The inbox tabs. Scheduled and Attended requests are listed under Approved. */
const tabs: { status: Status; label: string; shows: Status[] }[] = [
  { status: 'new', label: 'New', shows: ['new'] },
  { status: 'in-review', label: 'In review', shows: ['in-review'] },
  { status: 'needs-info', label: 'Needs info', shows: ['needs-info'] },
  { status: 'approved', label: 'Approved', shows: ['approved', 'scheduled', 'attended'] },
  { status: 'closed', label: 'Closed', shows: ['closed'] },
]

export function backoffice({ method, path, query, form, cookies }: SiteRequest): Reply {
  if (path === '/login') {
    if (method === 'GET') return ok(loginScreen(query.has('error')))
    const account = store.staff.find(
      (a) => a.name === form.get('name') && a.pin === form.get('pin'),
    )
    if (!account) return redirect('/backoffice/login?error=1')
    return redirect('/backoffice/inbox?tab=new', startSession('backoffice', account.name))
  }
  if (!sessionName('backoffice', cookies)) return redirect('/backoffice/login')

  if (path === '/') return redirect('/backoffice/inbox?tab=new')
  if (method === 'GET' && path === '/inbox') return ok(inboxScreen(query.get('tab') ?? 'new'))

  const personMatch = path.match(/^\/people\/(\d+)$/)
  if (method === 'GET' && personMatch) return personScreen(Number(personMatch[1]))

  const match = path.match(/^\/requests\/(\d+)(\/[a-z-]+)?$/)
  const request = match ? store.requests.get(Number(match[1])) : undefined
  if (!request) return notFound()
  const here = `/backoffice/requests/${request.id}`

  switch (`${method} ${match?.[2] ?? ''}`) {
    case 'GET ':
      return ok(requestScreen(request, query.get('modal')))
    case 'POST /assign':
      assign(request)
      return redirect(here)
    case 'POST /ask-info': {
      const picked = form.getAll('question').map(Number)
      if (picked.length === 0) return redirect(`${here}?modal=ask-info`)
      askInfo(request, picked)
      return redirect(here)
    }
    case 'POST /approve': {
      const picked = form.getAll('office').filter((id) => offices().some((o) => o.id === id))
      if (picked.length === 0) return redirect(`${here}?modal=approve`)
      approve(request, picked)
      return redirect(here)
    }
    case 'POST /reject': {
      const reason = (form.get('reason') ?? '').trim()
      if (!reason) return redirect(`${here}?modal=reject`)
      // v6 (catalog row 6): the reject modal asks for a category.
      const category = store.version >= 6 ? (form.get('category') ?? '').trim() : ''
      reject(request, reason, category || undefined)
      return redirect(here)
    }
    case 'GET /chat':
      return ok(chatScreen(request))
    case 'POST /chat': {
      const text = (form.get('text') ?? '').trim()
      if (text) request.messages.push({ from: 'staff', text, at: now() })
      return redirect(`${here}/chat`)
    }
    default:
      return notFound()
  }
}

// bo-login
function loginScreen(error: boolean): string {
  return page(
    'Back office',
    `<h1>Back office</h1>
<form method="post" action="/backoffice/login">
<label>Name <input type="text" name="name" autocomplete="off" data-testid="bo-login-name"></label>
<label>PIN <input type="text" inputmode="numeric" name="pin" autocomplete="off" data-testid="bo-login-pin"></label>
${error ? '<p>Wrong name or PIN</p>' : ''}
<button type="submit" data-testid="bo-login-submit">Log in</button>
</form>`,
  )
}

// bo-inbox
function inboxScreen(tab: string): string {
  const current = tabs.find((t) => t.status === tab) ?? tabs[0]
  const nav = tabs
    .map(
      (t) =>
        `<a href="/backoffice/inbox?tab=${t.status}" data-testid="inbox-tab-${t.status}"${t === current ? ' class="current"' : ''}>${t.label}</a>`,
    )
    .join('')
  const rows = [...store.requests.values()]
    .filter((r) => current?.shows.includes(r.status))
    .map((r) => {
      const href = `/backoffice/requests/${r.id}`
      const person = store.people.get(r.personId)
      return `<tr data-testid="inbox-row-${r.id}">
<td><a href="${href}">#${r.id}</a></td>
<td><a href="${href}">${esc(person?.name ?? '')}</a></td>
<td><a href="${href}">${esc(r.category)}</a></td>
<td data-testid="inbox-status-${r.id}"><a href="${href}">${label(r.status)}</a></td>
<td><a href="${href}">${when(r.updatedAt)}</a></td>
</tr>`
    })
    .join('\n')
  return page(
    'Inbox',
    `<h1>Inbox</h1>
<nav>${nav}</nav>
<table>
<tr><th>Request</th><th>Person</th><th>Category</th><th>Status</th><th>Updated</th></tr>
${rows || '<tr><td colspan="5" style="padding: 8px">No requests</td></tr>'}
</table>`,
  )
}

const rejectCategories = ['Not something we handle', 'Missing information', 'Already solved']

// bo-request, and its three modals: bo-ask-info, bo-approve, bo-reject
function requestScreen(request: Request, modal: string | null): string {
  const here = `/backoffice/requests/${request.id}`
  const person = store.people.get(request.personId)

  const actions = [
    canMove(request, 'in-review', 'staff')
      ? `<form method="post" action="${here}/assign" style="display:inline"><button type="submit" data-testid="bo-assign">Assign to me</button></form>`
      : '',
    canMove(request, 'needs-info', 'staff')
      ? `<a class="button" href="${here}?modal=ask-info" data-testid="bo-ask-info">Ask for info</a>`
      : '',
    canMove(request, 'approved', 'staff')
      ? `<a class="button" href="${here}?modal=approve" data-testid="bo-approve">Approve</a>`
      : '',
    canMove(request, 'closed', 'staff')
      ? `<a class="button secondary" href="${here}?modal=reject" data-testid="bo-reject">Reject</a>`
      : '',
  ].join('')

  const timeline = request.timeline.map((t) => `<li>${esc(t.label)} · ${when(t.at)}</li>`).join('')
  const photos =
    request.photos.map((p, i) => `<img src="${esc(imageSrc(p))}" alt="Photo ${i + 1}">`).join('') ||
    'No photos'
  const answers = (request.questions ?? [])
    .map((q, i) => `<dt>${esc(q)}</dt><dd>${esc(request.answers?.[i] ?? 'Not answered yet')}</dd>`)
    .join('')
  const lastMessages = request.messages
    .slice(-5)
    .map((m) => `<p class="${m.from}">${esc(m.text)}</p>`)
    .join('')

  let body = `<p><a href="/backoffice/inbox?tab=new">Inbox</a></p>
<h1>Request #${request.id}</h1>
<p>Status: <strong data-testid="bo-status">${label(request.status)}</strong></p>
<p>${esc(request.category)} · from <a href="/backoffice/people/${request.personId}" data-testid="bo-person-link">${esc(person?.name ?? '')}</a></p>
<p>${esc(request.details)}</p>
${request.reason ? `<p>Not approved: ${esc(request.reason)}</p>` : ''}
<p>${actions}</p>
<h2>Timeline</h2>
<ol data-testid="bo-timeline">${timeline}</ol>
<h2>Photos</h2>
<div class="photos" data-testid="bo-photos">${photos}</div>
${answers ? `<h2>Answers</h2><dl>${answers}</dl>` : ''}
<h2>Messages</h2>
<div class="chat" data-testid="bo-chat-panel">${lastMessages}<p><a href="${here}/chat">Open chat</a></p></div>`

  if (modal === 'ask-info') {
    const boxes = questions
      .map(
        (q, i) =>
          `<label><input type="checkbox" name="question" value="${i + 1}" data-testid="ask-question-${i + 1}"> ${esc(q)}</label>`,
      )
      .join('\n')
    body += dialog(
      'Ask for info',
      `<form method="post" action="${here}/ask-info">
${boxes}
<button type="submit" data-testid="ask-send">Send</button>
</form>`,
      here,
    )
  }
  if (modal === 'approve') {
    const boxes = offices()
      .map(
        (o) =>
          `<label><input type="checkbox" name="office" value="${o.id}" data-testid="approve-office-${o.id}"> ${esc(o.name)}</label>`,
      )
      .join('\n')
    body += dialog(
      'Approve',
      `<p>Each office you pick offers the person one appointment, two days from now at 10:00.</p>
<form method="post" action="${here}/approve">
${boxes}
<button type="submit" data-testid="approve-confirm">Approve</button>
</form>`,
      here,
    )
  }
  if (modal === 'reject') {
    // v6 (catalog row 6): a category for the rejection, first option picked.
    const category =
      store.version >= 6
        ? `<label>Category <select name="category" data-testid="reject-category">
${rejectCategories.map((c) => `<option>${esc(c)}</option>`).join('\n')}
</select></label>\n`
        : ''
    body += dialog(
      'Reject',
      `<form method="post" action="${here}/reject">
${category}<label>Reason <textarea name="reason" rows="3" data-testid="reject-reason"></textarea></label>
<button type="submit" data-testid="reject-confirm">Reject</button>
</form>`,
      here,
    )
  }
  return page(`Request #${request.id}`, body)
}

// bo-chat
function chatScreen(request: Request): string {
  const here = `/backoffice/requests/${request.id}`
  const messages = request.messages
    .map(
      (m, i) =>
        `<p class="${m.from}" data-testid="bo-chat-message-${i + 1}"><strong>${who(m.from)}</strong> · ${when(m.at)}: ${esc(m.text)}</p>`,
    )
    .join('\n')
  return page(
    'Messages',
    `<p><a href="${here}">Request #${request.id}</a></p>
<h1>Messages</h1>
<div class="chat">${messages}</div>
<form method="post" action="${here}/chat">
<label>Message <input type="text" name="text" autocomplete="off" data-testid="bo-chat-input"></label>
<button type="submit" data-testid="bo-chat-send">Send</button>
</form>`,
  )
}

// bo-person
function personScreen(id: number): Reply {
  const person = store.people.get(id)
  if (!person) return notFound()
  const requests = [...store.requests.values()]
    .filter((r) => r.personId === id)
    .map(
      (r) =>
        `<li><a href="/backoffice/requests/${r.id}">#${r.id}</a> · ${esc(r.category)} · ${label(r.status)}</li>`,
    )
    .join('')
  return ok(
    page(
      person.name,
      `<p><a href="/backoffice/inbox?tab=new">Inbox</a></p>
<h1 data-testid="person-name">${esc(person.name)}</h1>
${person.forWhom === 'other' ? `<p>Registered on behalf of ${esc(person.otherName ?? '')}</p>` : ''}
<p>ID number: <span data-testid="person-id-number">${esc(person.idNumber)}</span></p>
<p>ID photo: ${person.idPhoto ? 'added' : 'none'}</p>
<p>Phone: ${esc(person.phone)} · Email: ${esc(person.email)}</p>
<h2>Requests</h2>
<ul data-testid="person-requests">${requests}</ul>`,
    ),
  )
}

function who(from: 'staff' | 'person' | 'system'): string {
  return from === 'staff' ? 'Staff' : from === 'person' ? 'Person' : 'System'
}

/** The app sends plain base64; the browser sniffs the image type. */
function imageSrc(photo: string): string {
  return photo.startsWith('data:') ? photo : `data:image/jpeg;base64,${photo}`
}
