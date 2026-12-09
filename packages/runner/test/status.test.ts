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

// Silent if wrong: a screen with a spinner and an error banner read as the wrong status, or as ok.
test('the first status the config lists with an element on the screen wins', () => {
  const tree = screen(node('Something went wrong'), node(undefined, 'spinner'), node('Home'))
  assert.deepEqual(
    statusOf(tree, { loading: [{ id: 'spinner' }], error: ['Something went wrong'] }),
    { status: 'loading', by: { id: 'spinner' } },
  )
  assert.deepEqual(
    statusOf(tree, { error: ['Something went wrong'], loading: [{ id: 'spinner' }] }),
    { status: 'error', by: 'Something went wrong' },
  )
  // Within one status, any of its matchers; text is the whole text, ignoring case.
  assert.equal(statusOf(tree, { 'auth-wall': ['Sign in', 'home'] }).status, 'auth-wall')
  assert.equal(statusOf(tree, { 'empty-state': ['Nothing here'] }).status, 'ok')
  assert.equal(statusOf(tree, { error: ['wrong'] }).status, 'ok')
  assert.deepEqual(statusOf(tree, undefined), { status: 'ok' })
})
