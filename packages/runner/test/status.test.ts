import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ElementNode } from '@trazo/provider-api'
import { statusOf } from '../src/status.ts'

const node = (text?: string, id?: string): ElementNode => ({
  role: 'text',
  ...(text ? { text } : {}),
  ...(id ? { id } : {}),
  children: [],
})
const screen = (...children: ElementNode[]): ElementNode => ({ role: 'group', children })

// Silent if wrong: a screen with a spinner and an error banner read as the wrong status, or as ok;
// a list loading over "No requests yet" read as empty-state, which can be a baseline.
test('error, then loading, then auth-wall, then empty-state wins, whatever the config order', () => {
  const tree = screen(node('Something went wrong'), node(undefined, 'spinner'), node('Home'))
  for (const statuses of [
    { loading: [{ id: 'spinner' }], error: ['Something went wrong'] },
    { error: ['Something went wrong'], loading: [{ id: 'spinner' }] },
  ])
    assert.deepEqual(statusOf(tree, statuses), { status: 'error', by: 'Something went wrong' })
  const listing = screen(node('No requests yet'), node(undefined, 'spinner'))
  assert.deepEqual(
    statusOf(listing, { 'empty-state': ['No requests yet'], loading: [{ id: 'spinner' }] }),
    { status: 'loading', by: { id: 'spinner' } },
  )
  // Within one status, any of its matchers; text is the whole text, ignoring case.
  assert.equal(statusOf(tree, { 'auth-wall': ['Sign in', 'home'] }).status, 'auth-wall')
  assert.equal(statusOf(tree, { 'empty-state': ['Nothing here'] }).status, 'ok')
  assert.equal(statusOf(tree, { error: ['wrong'] }).status, 'ok')
  assert.deepEqual(statusOf(tree, undefined), { status: 'ok' })
})
