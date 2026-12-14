import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ElementNode } from '@trazo/provider-api'
import sharp from 'sharp'
import { imageSize, maskRects, scaleOf } from '../src/masks.ts'

// A root with the screen's size in tree units, and one timestamp line on it.
const screen = (w: number, h: number, stamp: [number, number, number, number]): ElementNode => ({
  role: 'group',
  children: [
    {
      role: 'group',
      bounds: [0, 0, w, h],
      children: [
        { role: 'text', id: 'chat-updated', text: 'Updated 23:41', bounds: stamp, children: [] },
      ],
    },
  ],
})

test('iOS: points times 3 (402 wide tree, 1206 wide image)', () => {
  const tree = screen(402, 874, [20, 100, 120, 18])
  assert.deepEqual(maskRects(tree, 1206, [{ id: 'chat-updated' }]), [[60, 300, 360, 54]])
  assert.deepEqual(maskRects(tree, 1206, [{ rect: [0, 0, 402, 54] }]), [[0, 0, 1206, 162]])
})

test('Android: pixels times 1, rounded outward', () => {
  const tree = screen(1080, 2400, [10.5, 20.2, 30, 10])
  assert.deepEqual(maskRects(tree, 1080, ['Updated 23:41']), [[10, 20, 31, 11]])
})

test('web: CSS pixels times 2 (390 wide tree, 780 wide image)', () => {
  const tree = screen(390, 844, [16, 200, 100, 20])
  assert.deepEqual(maskRects(tree, 780, [{ id: 'chat-updated' }, { rect: [10, 10, 100, 20] }]), [
    [32, 400, 200, 40],
    [20, 20, 200, 40],
  ])
})

test('a selector that is not found gives no rect and no error', () => {
  const tree = screen(390, 844, [16, 200, 100, 20])
  assert.deepEqual(maskRects(tree, 780, [{ id: 'nothing-here' }, 'No such text']), [])
  assert.deepEqual(maskRects({ role: 'group', children: [] }, 780, [{ rect: [0, 0, 1, 1] }]), [])
})

test('a site whose tree root is its centered column: scale from the page width, not the column', () => {
  // A 1440 wide screenshot of a page whose content is 1008 wide at x 216 (scale 1, not 1.43).
  const tree: ElementNode = {
    role: 'group',
    bounds: [216, 0, 1008, 612],
    children: [{ role: 'textbox', id: 'reject-reason', bounds: [534, 245, 360, 72], children: [] }],
  }
  assert.equal(scaleOf(tree, 1440), 1)
  assert.deepEqual(maskRects(tree, 1440, [{ id: 'reject-reason' }]), [[534, 245, 360, 72]])
  // A root that spans the screen keeps its own ratio.
  assert.equal(scaleOf({ role: 'group', bounds: [0, 0, 390, 844], children: [] }, 780), 2)
})

test('a centered column at 2x: the page width wins over the column width', () => {
  // A 1440 page at device scale 2 (2880 wide image) whose root collapsed to a 960 column at x 240.
  const tree: ElementNode = {
    role: 'group',
    bounds: [240, 0, 960, 900],
    children: [{ role: 'text', id: 'updated', bounds: [900, 40, 200, 20], children: [] }],
  }
  assert.equal(scaleOf(tree, 2880), 2)
  assert.deepEqual(maskRects(tree, 2880, [{ id: 'updated' }]), [[1800, 80, 400, 40]])
  // The reviewer's case at scale 1.
  assert.equal(scaleOf(tree, 1440), 1)
  // A main column that only has a sidebar on its left: its right edge is the page's.
  assert.equal(scaleOf({ role: 'group', bounds: [480, 0, 960, 900], children: [] }, 1440), 1)
})

test('a selector masks every element it matches: an id on three list rows gives three rects', () => {
  const row = (y: number, time: string): ElementNode => ({
    role: 'group',
    id: 'chat-row',
    bounds: [0, y, 390, 60],
    children: [
      { role: 'text', id: 'chat-time', text: time, bounds: [300, y + 20, 60, 20], children: [] },
    ],
  })
  const tree: ElementNode = {
    role: 'group',
    bounds: [0, 0, 390, 844],
    children: [row(100, '09:12'), row(160, '09:40'), row(220, '10:05')],
  }
  assert.deepEqual(maskRects(tree, 780, [{ id: 'chat-time' }]), [
    [600, 240, 120, 40],
    [600, 360, 120, 40],
    [600, 480, 120, 40],
  ])
  // By text: every node with that text; with `{ id, text }`, the text only when the id is on none.
  assert.equal(maskRects(tree, 780, ['09:40']).length, 1)
  assert.equal(maskRects(tree, 780, [{ id: 'nowhere', text: '10:05' }]).length, 1)
  assert.equal(maskRects(tree, 780, [{ id: 'chat-time', text: '10:05' }]).length, 3)
})

// Silent if wrong: with no width there is no scale, and every mask and status bar is compared.
test('the size of a stored image, from either format', async () => {
  for (const [width, height] of [
    [1206, 2622],
    [1, 1],
    [2880, 8193],
  ] as const)
    for (const channels of [3, 4] as const) {
      const image = sharp({ create: { width, height, channels, background: '#fffc' } })
      assert.deepEqual(imageSize(await image.png().toBuffer()), [width, height])
      assert.deepEqual(imageSize(await image.webp({ lossless: true }).toBuffer()), [width, height])
    }
  assert.equal(imageSize(new TextEncoder().encode('{"role":"group","children":[]}')), undefined)
})
