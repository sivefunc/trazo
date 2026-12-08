import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ElementNode } from '@trazo/provider-api'
import { diffTrees, sentence } from '../src/tree.ts'

type Opts = { id?: string; text?: string; at?: [number, number, number, number] }
const n = (role: string, o: Opts, children: ElementNode[] = []): ElementNode => {
  const node: ElementNode = { role, children }
  if (o.id) node.id = o.id
  if (o.text) node.text = o.text
  if (o.at) node.bounds = o.at
  return node
}
const screen = (...children: ElementNode[]) => n('group', { at: [0, 0, 390, 844] }, children)
const row = (y: number, o: Opts, role = 'text') => n(role, { ...o, at: [16, y, 358, 40] })

test('a text change on a node with an id', () => {
  const a = screen(
    row(100, { text: 'Review' }),
    row(700, { id: 'review-send', text: 'Send' }, 'button'),
  )
  const b = screen(
    row(100, { text: 'Review' }),
    row(700, { id: 'review-send', text: 'Send request' }, 'button'),
  )
  assert.deepEqual(diffTrees(a, b), [
    { kind: 'text', id: 'review-send', role: 'button', from: 'Send', to: 'Send request' },
  ])
})

test('a text change on a node without an id', () => {
  const a = screen(
    row(50, { text: 'New request' }),
    row(100, { id: 'f', text: 'Category' }),
    row(150, { text: 'Next' }),
  )
  const b = screen(
    row(50, { text: 'Your request' }),
    row(100, { id: 'f', text: 'Category' }),
    row(150, { text: 'Next' }),
  )
  assert.deepEqual(diffTrees(a, b), [
    { kind: 'text', role: 'text', from: 'New request', to: 'Your request' },
  ])
})

test('an added switch pushes the rest down: one addition, no moves', () => {
  const a = screen(
    row(100, { id: 'details-title', text: 'Title' }),
    row(150, { id: 'details-notes', text: 'Notes' }),
    row(200, { text: 'Continue' }, 'button'),
  )
  const b = screen(
    row(100, { id: 'details-title', text: 'Title' }),
    row(150, { id: 'details-urgent', text: 'Urgent' }, 'switch'),
    row(200, { id: 'details-notes', text: 'Notes' }),
    row(250, { text: 'Continue' }, 'button'),
  )
  assert.deepEqual(diffTrees(a, b), [
    { kind: 'added', id: 'details-urgent', role: 'switch', text: 'Urgent' },
  ])
})

test('a removed node', () => {
  const a = screen(
    row(100, { text: 'Home' }),
    row(150, { id: 'home-tutorial', text: 'Tutorial' }, 'button'),
    row(200, { text: 'Help' }),
  )
  const b = screen(row(100, { text: 'Home' }), row(200, { text: 'Help' }))
  assert.deepEqual(diffTrees(a, b), [
    { kind: 'removed', id: 'home-tutorial', role: 'button', text: 'Tutorial' },
  ])
})

test('the Android keyboard is left out of the tree diff', () => {
  const a = screen(row(100, { id: 'login-pin', text: '1234' }))
  // Android puts the keyboard in a window of its own, a child of the root.
  const keyboard = n('group', { at: [0, 500, 390, 344] }, [
    n('group', { id: 'android:id/content', at: [0, 500, 390, 300] }, [
      n('group', { id: 'android:id/parentPanel', at: [0, 500, 390, 300] }, [
        n('group', { id: 'android:id/inputArea', at: [0, 500, 390, 300] }, [
          n('group', { id: 'com.google.android.inputmethod.latin:id/keyboard_holder' }, [
            row(600, { text: '1' }, 'button'),
            row(650, { text: '2' }, 'button'),
          ]),
        ]),
      ]),
    ]),
    n('group', { id: 'android:id/input_method_navigation_bar_view', at: [0, 800, 390, 44] }),
  ])
  const b = screen(row(100, { id: 'login-pin', text: '1234' }), keyboard)
  assert.deepEqual(diffTrees(a, b), [])
})

test('a list that scrolled is not reported as many moves', () => {
  const items = (dy: number) =>
    Array.from({ length: 8 }, (_, i) =>
      row(120 + i * 80 - dy, { id: `request-${1001 + i}`, text: `#${1001 + i} · Repair` }),
    )
  const a = screen(row(40, { text: 'My requests' }), ...items(0))
  const b = screen(row(40, { text: 'My requests' }), ...items(240))
  assert.deepEqual(diffTrees(a, b), [])
})

test('sentences', () => {
  assert.equal(
    sentence({ kind: 'text', id: 'review-send', role: 'button', from: 'Send', to: 'Send request' }),
    '"Send" became "Send request" (button review-send)',
  )
  assert.equal(
    sentence({ kind: 'added', id: 'details-urgent', role: 'switch', text: 'Urgent' }),
    'Added switch "Urgent" (details-urgent)',
  )
  assert.equal(
    sentence({ kind: 'removed', role: 'text', text: 'Tutorial' }),
    'Removed text "Tutorial"',
  )
  assert.equal(
    sentence({
      kind: 'moved',
      id: 'review-photos',
      role: 'button',
      text: 'Add photos',
      dx: 0,
      dy: -50,
    }),
    'Moved button "Add photos" up 50 (review-photos)',
  )
})
