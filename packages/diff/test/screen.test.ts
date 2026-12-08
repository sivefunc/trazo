import assert from 'node:assert/strict'
import { test } from 'node:test'
import sharp from 'sharp'
import { diffScreen } from '../src/screen.ts'

const white = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 4, background: '#ffffff' } })
    .png()
    .toBuffer()
    .then((b) => new Uint8Array(b))

const tree = (h: number) =>
  new TextEncoder().encode(
    JSON.stringify({
      role: 'group',
      bounds: [0, 0, 400, h],
      children: [{ role: 'text', text: 'Title', bounds: [10, 10, 100, 20], children: [] }],
    }),
  )

test('a taller screenshot says its size changed once, not also "something changed" in the strip', async () => {
  const objects = new Map<string, Uint8Array>([
    ['a', await white(400, 800)],
    ['b', await white(400, 860)],
    ['ta', tree(800)],
    ['tb', tree(860)],
  ])
  const load = async (h: string) => objects.get(h) as Uint8Array
  const cap = (image: string, t: string) => ({
    target: 'mobile',
    screen: 's',
    image,
    tree: t,
    masks: [],
    replaces: [],
  })
  const d = await diffScreen(cap('a', 'ta'), cap('b', 'tb'), load)
  assert.deepEqual(d.pixels.changed, [[0, 800, 400, 60]])
  assert.deepEqual(d.sentences, ['The screenshot size changed from 400×800 to 400×860.'])
})
