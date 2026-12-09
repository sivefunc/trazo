import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ElementNode } from '@trazo/provider-api'
import { pickLandmarks } from '../src/landmarks.ts'

const n = (
  bounds: [number, number, number, number],
  text?: string,
  id?: string,
  role = 'text',
): ElementNode => ({
  role,
  bounds,
  ...(text ? { text } : {}),
  ...(id ? { id } : {}),
  children: [],
})

// A screen with a date, a counter, a time, a record id and two stable ids, top to bottom.
const tree: ElementNode = {
  role: 'group',
  bounds: [0, 0, 390, 844],
  children: [
    n([0, 10, 60, 20], '9:41'), // the status bar, on a phone
    n([16, 60, 300, 30], 'My requests'),
    n([16, 100, 200, 20], 'Updated 8 Dec 2026'),
    n([16, 130, 120, 20], '3 open'),
    n([16, 160, 300, 40], undefined, 'request-status-1001'),
    n([16, 210, 300, 40], undefined, 'requests-filter-open'),
    n([16, 260, 300, 40], 'Last seen 10:27', 'last-seen'),
    n([16, 320, 300, 40], 'Closed'),
    n([16, 380, 300, 40], 'Search', undefined, 'textbox'),
    n([16, 700, 300, 40], undefined, 'home-new'),
  ],
}

// Silent if wrong: a landmark that changes every run fails the arrival check at random.
test('landmarks are the stable ids first, then short texts with no number, date or time', () => {
  assert.deepEqual(pickLandmarks(tree, { phone: true }), [
    { id: 'requests-filter-open' },
    { id: 'last-seen' },
    { id: 'home-new' },
    'My requests',
    'Closed',
  ])
})

test('what lies inside a mask is never a landmark, and fewer than two is none', () => {
  const masked = pickLandmarks(tree, { phone: true, masks: [[0, 200, 390, 480]] })
  assert.deepEqual(masked, [{ id: 'home-new' }, 'My requests'])
  const bare: ElementNode = { role: 'group', children: [n([0, 0, 10, 10], 'Only one')] }
  assert.deepEqual(pickLandmarks(bare, { phone: false }), [])
})

// Silent if wrong: a record number of one or two digits, or a Spanish date word, kept
// as a landmark fails the arrival check once the data changes.
test('an id with any digit, and day, month and moment words in Spanish, are never landmarks', () => {
  const es: ElementNode = {
    role: 'group',
    children: [
      n([0, 0, 100, 20], undefined, 'case-row-52'),
      n([0, 30, 100, 20], undefined, 'tab-2'),
      n([0, 60, 100, 20], 'Hoy'),
      n([0, 90, 100, 20], 'Ayer'),
      n([0, 120, 100, 20], 'hace un momento'),
      n([0, 150, 100, 20], 'Miércoles'),
      n([0, 180, 100, 20], 'Llega mañana'),
      n([0, 210, 100, 20], 'dic'),
      n([0, 240, 100, 20], 'Mis solicitudes'),
      n([0, 270, 100, 20], 'Marcar como leída'), // "mar" inside a word is no month
      n([0, 300, 100, 20], undefined, 'solicitudes-lista'),
    ],
  }
  assert.deepEqual(pickLandmarks(es, { phone: false }), [
    { id: 'solicitudes-lista' },
    'Mis solicitudes',
    'Marcar como leída',
  ])
})

const screen = (...children: ElementNode[]): ElementNode => ({ role: 'group', children })
const id = (y: number, name: string, ...children: ElementNode[]): ElementNode => ({
  ...n([0, y, 100, 20], undefined, name),
  children,
})

// Silent if wrong: a landmark from one visit's state (the empty list of a new person)
// fails every later visit that does not share it, saying it landed on the wrong screen.
test("what a status marks, and what another visit lacks, is not the screen's own", () => {
  const home = screen(
    id(0, 'home-offline'), // a banner the status selector names: comes and goes
    id(20, 'home-greeting'),
    id(40, 'home-new-request'),
    id(60, 'home-list'), // not on the other visit
    id(80, 'home-empty', n([0, 80, 100, 20], 'No requests yet')),
    n([0, 100, 100, 20], 'Requests'),
  )
  const other = screen(
    id(0, 'home-greeting'),
    id(20, 'home-new-request'),
    n([0, 40, 9, 9], 'Requests'),
  )
  assert.deepEqual(
    pickLandmarks(home, {
      phone: false,
      statuses: [{ id: 'home-empty' }, { id: 'home-offline' }, 'Nothing here'],
      visits: [other],
    }),
    [{ id: 'home-greeting' }, { id: 'home-new-request' }, 'Requests'],
  )
})

// Silent if wrong: a native container id on every screen (`RNSScreen`, a
// toolbar) tells nothing about which screen this is, and may come and go.
test("what is on half of the target's other screens or more is the app's frame, not a landmark", () => {
  const frame = (...own: ElementNode[]) => screen(id(0, 'Toolbar'), id(10, 'RNSScreen', ...own))
  const home = frame(id(20, 'home-greeting'), id(40, 'home-new-request'), id(60, 'tab-bar'))
  const others = [
    frame(id(20, 'requests-list'), id(60, 'tab-bar')),
    frame(id(20, 'profile-name')),
    frame(id(20, 'chat-input')),
    screen(id(20, 'login-pin')), // the login has no frame
  ]
  assert.deepEqual(pickLandmarks(home, { phone: false, others }), [
    { id: 'home-greeting' },
    { id: 'home-new-request' },
    { id: 'tab-bar' }, // on 1 of 4 other screens: kept
  ])
})
