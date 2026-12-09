import assert from 'node:assert/strict'
import { test } from 'node:test'
import sharp from 'sharp'
import { maskRects } from '../src/masks.ts'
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

test("the iOS status bar row is the system's, island and all, between its items too", async () => {
  // A 402×874 phone screen at 1×: the status bar row holds the clock and the battery; one
  // screenshot shows the Dynamic Island between them, the other does not.
  const phoneTree = new TextEncoder().encode(
    JSON.stringify({
      role: 'group',
      bounds: [0, 0, 402, 874],
      children: [
        {
          role: 'group',
          bounds: [0, 0, 402, 54],
          children: [
            { role: 'text', text: '9:41', bounds: [62, 21, 39, 22], children: [] },
            { role: 'text', text: 'Cellular', bounds: [277, 25, 20, 13], children: [] },
            { role: 'text', text: '100% battery power', bounds: [333, 25, 29, 14], children: [] },
          ],
        },
        { role: 'text', id: 'title', text: 'Code', bounds: [16, 80, 200, 30], children: [] },
      ],
    }),
  )
  const plain = await white(402, 874)
  const island = await sharp(plain)
    .composite([
      {
        input: { create: { width: 95, height: 37, channels: 4, background: '#000000' } },
        left: 153,
        top: 13,
      },
    ])
    .png()
    .toBuffer()
    .then((b) => new Uint8Array(b))
  const objects = new Map<string, Uint8Array>([
    ['plain', plain],
    ['island', island],
    ['t', phoneTree],
  ])
  const load = async (h: string) => objects.get(h) as Uint8Array
  const cap = (image: string, platform: string) => ({
    target: 'mobile',
    screen: 'code',
    image,
    tree: 't',
    masks: [],
    replaces: [],
    platform,
  })
  const ios = await diffScreen(cap('island', 'ios'), cap('plain', 'ios'), load)
  assert.deepEqual(ios.pixels.changed, [])
  assert.deepEqual(ios.sentences, [])
  // Below the row it is the app's: the same black box over the title is a change.
  const overTitle = await sharp(plain)
    .composite([
      {
        input: { create: { width: 95, height: 37, channels: 4, background: '#000000' } },
        left: 16,
        top: 80,
      },
    ])
    .png()
    .toBuffer()
    .then((b) => new Uint8Array(b))
  objects.set('over-title', overTitle)
  const app = await diffScreen(cap('over-title', 'ios'), cap('plain', 'ios'), load)
  assert.notDeepEqual(app.pixels.changed, [])
})

test('a masked id on every list row: no row reports its text change (every match is masked)', async () => {
  // Three article rows, each with a date that changes from run to run.
  const list = (dates: string[]) =>
    new TextEncoder().encode(
      JSON.stringify({
        role: 'group',
        bounds: [0, 0, 400, 800],
        children: dates.map((d, i) => ({
          role: 'group',
          id: 'article-row',
          bounds: [0, 100 + i * 80, 400, 80],
          children: [
            {
              role: 'text',
              text: `Article ${i + 1}`,
              bounds: [10, 110 + i * 80, 200, 20],
              children: [],
            },
            {
              role: 'text',
              id: 'article-date',
              text: d,
              bounds: [300, 110 + i * 80, 90, 20],
              children: [],
            },
          ],
        })),
      }),
    )
  const ta = list(['1 Dec', '2 Dec', '3 Dec'])
  const tb = list(['4 Dec', '5 Dec', '6 Dec'])
  const mask = (t: Uint8Array) =>
    maskRects(JSON.parse(new TextDecoder().decode(t)), 400, [{ id: 'article-date' }])
  const objects = new Map<string, Uint8Array>([
    ['img', await white(400, 800)],
    ['ta', ta],
    ['tb', tb],
  ])
  const load = async (h: string) => objects.get(h) as Uint8Array
  const cap = (t: string, masks: [number, number, number, number][]) => ({
    target: 'site',
    screen: 'articles',
    image: 'img',
    tree: t,
    masks,
    replaces: [],
    platform: 'web',
  })
  assert.equal(mask(ta).length, 3)
  const d = await diffScreen(cap('ta', mask(ta)), cap('tb', mask(tb)), load)
  assert.deepEqual(d.tree, [])
  assert.deepEqual(d.sentences, [])
  // Unmasked, all three dates are reported: the test sees what the mask hides.
  const open = await diffScreen(cap('ta', []), cap('tb', []), load)
  assert.equal(open.tree.length, 3)
})

test('a masked element hides the text runs inside it that have no bounds of their own', async () => {
  // A web element with mixed content: a text run (no box of its own) beside a child element. The
  // mask is on the element; the run changes from run to run, a heading outside it does not.
  const page = (time: string, heading: string) =>
    new TextEncoder().encode(
      JSON.stringify({
        role: 'group',
        bounds: [0, 0, 400, 800],
        children: [
          { role: 'text', text: heading, bounds: [10, 10, 200, 20], children: [] },
          {
            role: 'group',
            bounds: [10, 100, 380, 40],
            children: [
              { role: 'text', text: `Sent ${time}`, children: [] },
              {
                role: 'group',
                id: 'message-time',
                bounds: [300, 110, 80, 20],
                children: [
                  { role: 'text', text: time, children: [] },
                  { role: 'text', text: '(edited)', bounds: [340, 110, 40, 20], children: [] },
                ],
              },
            ],
          },
        ],
      }),
    )
  const objects = new Map<string, Uint8Array>([
    ['img', await white(400, 800)],
    ['ta', page('7:53', 'Inbox')],
    ['tb', page('8:10', 'Inbox')],
    ['tc', page('8:10', 'Outbox')],
  ])
  const load = async (h: string) => objects.get(h) as Uint8Array
  const mask = (t: string) =>
    maskRects(JSON.parse(new TextDecoder().decode(objects.get(t))), 400, [{ id: 'message-time' }])
  const cap = (t: string, masks: [number, number, number, number][]) => ({
    target: 'site',
    screen: 'inbox',
    image: 'img',
    tree: t,
    masks,
    replaces: [],
    platform: 'web',
  })
  // The run inside the masked element says nothing; the one beside it (its ancestor is not
  // masked) still does.
  const d = await diffScreen(cap('ta', mask('ta')), cap('tb', mask('tb')), load)
  assert.deepEqual(d.sentences, ['"Sent 7:53" became "Sent 8:10" (text)'])
  // Unmasked, both runs are reported: the test sees what the mask hides.
  const open = await diffScreen(cap('ta', []), cap('tb', []), load)
  assert.equal(open.tree.length, 2)
  // A change outside the mask is still reported next to a masked one.
  const out = await diffScreen(cap('tb', mask('tb')), cap('tc', mask('tc')), load)
  assert.deepEqual(out.sentences, ['"Inbox" became "Outbox" (text)'])
})
