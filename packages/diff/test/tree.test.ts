import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ElementNode } from '@trazo/provider-api'
import { diffTrees, diffTreesPlaced, flatten, sentence, type TreeChange } from '../src/tree.ts'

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
  assert.deepEqual(diffTrees(a, b, true), [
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
  assert.deepEqual(diffTrees(a, b, true), [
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
  assert.deepEqual(diffTrees(a, b, true), [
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
  assert.deepEqual(diffTrees(a, b, true), [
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
  assert.deepEqual(diffTrees(a, b, true), [])
})

test('a list that scrolled is not reported as many moves', () => {
  const items = (dy: number) =>
    Array.from({ length: 8 }, (_, i) =>
      row(120 + i * 80 - dy, { id: `request-${1001 + i}`, text: `#${1001 + i} · Repair` }),
    )
  const a = screen(row(40, { text: 'My requests' }), ...items(0))
  const b = screen(row(40, { text: 'My requests' }), ...items(240))
  assert.deepEqual(diffTrees(a, b, true), [])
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

test('a label that changed and shifted with its neighbors is not also moved', () => {
  const a = screen(
    row(100, { id: 'title', text: 'Review' }),
    row(150, { id: 'details', text: 'Window' }),
    row(200, { text: 'Send' }, 'button'),
    row(250, { id: 'cancel', text: 'Cancel' }),
  )
  const b = screen(
    row(50, { id: 'banner', text: 'Offline' }),
    row(150, { id: 'title', text: 'Review' }),
    row(200, { id: 'details', text: 'Window' }),
    row(250, { text: 'Send request' }, 'button'),
    row(300, { id: 'cancel', text: 'Cancel' }),
  )
  assert.deepEqual(diffTrees(a, b, true), [
    { kind: 'added', id: 'banner', role: 'text', text: 'Offline' },
    { kind: 'text', role: 'button', from: 'Send', to: 'Send request' },
  ])
})

test('the iOS keyboard is left out, and the app around it is kept', () => {
  const app = (...extra: ElementNode[]) =>
    n('group', {}, [
      n('group', { text: 'Example', at: [0, 0, 402, 874] }, [
        n('group', { at: [0, 0, 402, 874] }, [row(100, { id: 'login-pin', text: 'PIN' })]),
        ...extra,
      ]),
    ])
  const keyboard = [
    n('group', { id: 'inputView', at: [0, 572, 402, 302] }),
    n('group', { at: [0, 572, 402, 302] }, [
      n('group', { id: 'UIKeyboardLayoutStar Preview', at: [0, 589, 402, 227] }, [
        row(596, { text: '1' }),
        row(650, { text: '2' }),
      ]),
      n('text', { id: 'dictation', text: 'Dictate', at: [325, 805, 68, 69] }),
    ]),
  ]
  assert.deepEqual(diffTrees(app(), app(...keyboard), true), [])
  const changed = app(...keyboard)
  ;(changed.children[0] as ElementNode).children[0] = n('group', { at: [0, 0, 402, 874] }, [
    row(100, { id: 'login-pin', text: 'Code' }),
  ])
  assert.equal(diffTrees(app(), changed, true).length, 1)
})

test('a field inserted in a dialog over a page: the dialog content shifted together, not moved', () => {
  // The dialog's nodes read interleaved with the page's by height (v6's bo-reject).
  const page = (y: number, text: string) => n('heading', { text, at: [240, y, 960, 28] })
  const a = screen(
    page(74, 'Request #1001'),
    n('heading', { text: 'Reject', at: [534, 179, 372, 28] }),
    n('textbox', { id: 'reject-reason', at: [534, 245, 360, 72] }),
    page(284, 'Timeline'),
    n('button', { id: 'reject-confirm', text: 'Reject it', at: [534, 332, 80, 36] }),
    page(350, 'In review'),
    page(388, 'Photos'),
    n('link', { text: 'Cancel', at: [534, 400, 50, 18] }),
  )
  const b = screen(
    page(74, 'Request #1001'),
    n('heading', { text: 'Reject', at: [534, 179, 372, 28] }),
    n('textbox', { id: 'reject-category', at: [605, 228, 169, 19] }),
    n('textbox', { id: 'reject-reason', at: [534, 273, 360, 72] }),
    page(284, 'Timeline'),
    page(350, 'In review'),
    n('button', { id: 'reject-confirm', text: 'Reject it', at: [534, 360, 80, 36] }),
    page(388, 'Photos'),
    n('link', { text: 'Cancel', at: [534, 428, 50, 18] }),
  )
  const placed = diffTreesPlaced(a, b, true)
  assert.deepEqual(
    placed.changes.map((c) => c.change),
    [{ kind: 'added', id: 'reject-category', role: 'textbox' }],
  )
  assert.equal(placed.shifted.length, 3)
})

test('a node that moved alone among nodes that did not is still a move', () => {
  const a = screen(
    row(100, { text: 'One' }),
    row(200, { text: 'Two' }),
    row(300, { text: 'Three' }),
  )
  const b = screen(
    row(100, { text: 'One' }),
    row(240, { text: 'Two' }),
    row(300, { text: 'Three' }),
  )
  assert.deepEqual(diffTrees(a, b, true), [
    { kind: 'moved', role: 'text', text: 'Two', dx: 0, dy: 40 },
  ])
})

test('a window that holds the keyboard and the app keeps the app, and leaves the keyboard out', () => {
  const keys = n('group', { id: 'com.google.android.inputmethod.latin:id/keyboard_holder' }, [
    row(600, { text: '1' }, 'button'),
  ])
  const window = (text: string, withKeys: boolean) =>
    n('group', { at: [0, 0, 390, 844] }, [
      row(100, { id: 'login-pin', text }),
      ...(withKeys ? [keys] : []),
    ])
  const a = screen(window('1234', false))
  const b = screen(window('9999', true))
  assert.deepEqual(diffTrees(a, b, true), [
    { kind: 'text', id: 'login-pin', role: 'text', from: '1234', to: '9999' },
  ])
})

test('a node that keeps its id but changes role says so', () => {
  const node = (role: string) => ({
    role: 'group',
    bounds: [0, 0, 400, 800] as [number, number, number, number],
    children: [
      {
        role,
        id: 'review-send',
        text: 'Send',
        bounds: [10, 700, 380, 44] as [number, number, number, number],
        children: [],
      },
    ],
  })
  const changes = diffTrees(node('button'), node('text'), true)
  assert.deepEqual(changes, [
    { kind: 'role', id: 'review-send', role: 'text', text: 'Send', from: 'button' },
  ])
  assert.equal(sentence(changes[0] as TreeChange), 'button "Send" became text (review-send)')
  // group and text are both "no role": the iOS tree flips an id between them from run to run.
  assert.deepEqual(diffTrees(node('group'), node('text'), true), [])
})

test("the iOS Live Text layer over an image is the system's: left out, with its untagged notes", () => {
  const t = (text: string, bounds: [number, number, number, number], id?: string): ElementNode => ({
    role: 'text',
    text,
    bounds,
    children: [],
    ...(id ? { id } : {}),
  })
  const liveText: ElementNode = {
    role: 'group',
    bounds: [23, 117, 355, 637],
    children: [
      {
        role: 'group',
        text: 'ACME\nTOOLS',
        bounds: [23, 117, 355, 637],
        children: [
          t('ACME', [23, 345, 316, 127], 'com.apple.visionkit.textElement'),
          t('TOOLS', [62, 473, 267, 27], 'com.apple.visionkit.textElement'),
        ],
      },
      t('A subject can be lifted from the background', [23, 117, 355, 637]),
      t('Live Text', [335, 711, 35, 35], 'com.apple.visionkit.liveTextButton'),
    ],
  }
  const video = (layer: boolean): ElementNode => ({
    role: 'group',
    bounds: [0, 0, 402, 874],
    children: [
      {
        role: 'group',
        id: 'video-view',
        bounds: [0, 117, 402, 637],
        children: [
          {
            role: 'group',
            bounds: [0, 117, 402, 637],
            children: [t('Video', [0, 117, 402, 637]), ...(layer ? [liveText] : [])],
          },
        ],
      },
      t('Continue', [16, 766, 370, 54], 'continue'),
    ],
  })
  assert.deepEqual(flatten(video(true), true), flatten(video(false), true))
  // Off a phone nothing is left out.
  assert.notDeepEqual(flatten(video(true), false), flatten(video(false), false))
})
