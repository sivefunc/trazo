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
