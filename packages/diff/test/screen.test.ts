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
    platform: 'ios',
  })
  const d = await diffScreen(cap('a', 'ta'), cap('b', 'tb'), load)
  assert.deepEqual(d.pixels.changed, [[0, 800, 400, 60]])
  assert.deepEqual(d.sentences, ['The screenshot size changed from 400×800 to 400×860.'])
})

test("a site's header clock and a nav link about batteries are content, not a status bar", async () => {
  // A 1440×900 site: the header shows the time and a "Battery health" link, in the top 8 %.
  const site = (clock: string, link: string) =>
    new TextEncoder().encode(
      JSON.stringify({
        role: 'group',
        bounds: [0, 0, 1440, 900],
        children: [
          { role: 'text', id: 'clock', text: clock, bounds: [1300, 20, 60, 20], children: [] },
          { role: 'link', text: link, bounds: [40, 20, 160, 20], children: [] },
        ],
      }),
    )
  const objects = new Map<string, Uint8Array>([
    ['img', await white(1440, 900)],
    ['ta', site('10:42', 'Battery health')],
    ['tb', site('11:07', 'Battery status')],
  ])
  const load = async (h: string) => objects.get(h) as Uint8Array
  const cap = (t: string, platform: string) => ({
    target: 'office',
    screen: 'home',
    image: 'img',
    tree: t,
    masks: [],
    replaces: [],
    platform,
  })
  const web = await diffScreen(cap('ta', 'web'), cap('tb', 'web'), load)
  assert.deepEqual(web.sentences, [
    '"Battery health" became "Battery status" (link)',
    '"10:42" became "11:07" (text clock)',
  ])
  // The same tree from a phone: the status bar's clock and battery are the system's.
  const phone = await diffScreen(cap('ta', 'ios'), cap('tb', 'ios'), load)
  assert.deepEqual(phone.sentences, [])
})
