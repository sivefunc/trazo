import assert from 'node:assert/strict'
import { test } from 'node:test'
import sharp from 'sharp'
import { diffImages, type Rect } from '../src/pixels.ts'

// Synthetic screens: white, a grey header bar that never changes, and boxes.
type Box = { rect: Rect; color: [number, number, number] }

async function png(w: number, h: number, boxes: Box[]): Promise<Uint8Array> {
  const px = new Uint8Array(w * h * 4).fill(255)
  for (const { rect, color } of [
    { rect: [0, 0, w, 60] as Rect, color: [90, 90, 90] as Box['color'] },
    ...boxes,
  ]) {
    const [x, y, bw, bh] = rect
    for (let j = y; j < y + bh; j++)
      for (let i = x; i < x + bw; i++) px.set([...color, 255], (j * w + i) * 4)
  }
  const out = await sharp(px, { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toBuffer()
  return new Uint8Array(out)
}

const blue: Box['color'] = [30, 100, 230]
const green: Box['color'] = [30, 170, 80]
const near = (a: Rect, b: Rect, by = 8) => a.every((v, i) => Math.abs(v - (b[i] as number)) <= by)

test('identical images: nothing', async () => {
  const a = await png(400, 800, [{ rect: [150, 300, 100, 40], color: blue }])
  const d = await diffImages(a, a)
  assert.equal(d.sizeChanged, false)
  assert.equal(d.changedRatio, 0)
  assert.deepEqual(d.changed, [])
  assert.deepEqual(d.moved, [])
  assert.ok(d.highlight.length > 0)
})

test('a recolored 100×40 box: one changed region near its rect', async () => {
  const a = await png(400, 800, [{ rect: [150, 300, 100, 40], color: blue }])
  const b = await png(400, 800, [{ rect: [150, 300, 100, 40], color: green }])
  const d = await diffImages(a, b)
  assert.equal(d.changed.length, 1)
  assert.ok(near(d.changed[0] as Rect, [150, 300, 100, 40]), `got ${d.changed[0]}`)
  assert.deepEqual(d.moved, [])
})

test('the same box shifted down 60 px: one moved, no changed', async () => {
  const a = await png(400, 800, [{ rect: [150, 300, 100, 40], color: blue }])
  const b = await png(400, 800, [{ rect: [150, 360, 100, 40], color: blue }])
  const d = await diffImages(a, b)
  assert.deepEqual(d.changed, [])
  assert.equal(d.moved.length, 1)
  const m = d.moved[0]
  assert.ok(m)
  assert.equal(m.dy, 60)
  assert.equal(m.dx, 0)
  assert.ok(near(m.from, [150, 300, 100, 40]), `from ${m.from}`)
  assert.ok(m.score >= 0.88)
})

test('a change under a mask: nothing', async () => {
  const a = await png(400, 800, [{ rect: [150, 300, 100, 40], color: blue }])
  const b = await png(400, 800, [{ rect: [150, 300, 100, 40], color: green }])
  const d = await diffImages(a, b, { masks: [[140, 290, 120, 60]] })
  assert.equal(d.changedRatio, 0)
  assert.deepEqual(d.changed, [])
  assert.deepEqual(d.moved, [])
})

test('different heights: size changed, and only the extra strip changed', async () => {
  const boxes = [{ rect: [150, 300, 100, 40] as Rect, color: blue }]
  const a = await png(400, 800, boxes)
  const b = await png(400, 860, boxes)
  const d = await diffImages(a, b)
  assert.equal(d.sizeChanged, true)
  assert.deepEqual(d.sizeA, [400, 800])
  assert.deepEqual(d.sizeB, [400, 860])
  assert.deepEqual(d.changed, [[0, 800, 400, 60]])
  assert.deepEqual(d.moved, [])
})
