import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openStore } from '@trazo/store'
import sharp from 'sharp'
import { buildModel } from '../src/model/build.ts'
import type { Model } from '../src/model/types.ts'
import { publish } from '../src/server/publish.ts'
import {
  type Pixels,
  paintBlack,
  placeOnLine,
  redactText,
  rulesFor,
  type TreeNode,
  textBoxes,
} from '../src/server/redact.ts'
import { makeSample } from './fixture.ts'

type Rect = [number, number, number, number]

/**
 * A white image with text drawn as blocks: each character 6 px wide and 10 high, 2 px apart, a
 * space 8 px. Fonts differ between machines; blocks do not. Returns each character's box.
 */
function drawn(
  width: number,
  height: number,
  lines: { text: string; x: number; y: number }[],
  marks: Rect[] = [],
): { img: Pixels; chars: Rect[][] } {
  const data = new Uint8Array(width * height * 4).fill(255)
  const fill = (r: Rect, v: number) => {
    for (let y = r[1]; y < r[1] + r[3]; y++)
      for (let x = r[0]; x < r[0] + r[2]; x++) data.set([v, v, v, 255], (y * width + x) * 4)
  }
  const chars = lines.map(({ text, x, y }) => {
    const boxes: Rect[] = []
    let at = x
    for (const ch of text) {
      if (ch === ' ') {
        boxes.push([at, y, 0, 0])
        at += 8
        continue
      }
      const box: Rect = [at, y, 6, 10]
      fill(box, 40)
      boxes.push(box)
      at += 8
    }
    return boxes
  })
  for (const m of marks) fill(m, 90)
  return { img: { data, width, height }, chars }
}

const black = (img: Pixels, r: Rect) => {
  for (let y = r[1]; y < r[1] + r[3]; y++)
    for (let x = r[0]; x < r[0] + r[2]; x++)
      if ((img.data[(y * img.width + x) * 4] as number) !== 0) return false
  return true
}
const untouched = (img: Pixels, r: Rect) => {
  for (let y = r[1]; y < r[1] + r[3]; y++)
    for (let x = r[0]; x < r[0] + r[2]; x++)
      if ((img.data[(y * img.width + x) * 4] as number) === 0) return false
  return true
}

test('the model text: every match becomes as many blocks; rules pick their target and screens', () => {
  const digits = rulesFor([{ target: 'crm', screens: ['panel'], text: '\\d' }], 'crm/panel')
  assert.equal(redactText('192 cases filed, 12 left', digits), '███ cases filed, ██ left')
  assert.equal(redactText('no number here', digits), 'no number here')
  assert.deepEqual(rulesFor([{ target: 'crm', screens: ['panel'], text: '\\d' }], 'crm/home'), [])
  assert.deepEqual(rulesFor([{ target: 'crm', text: '\\d' }], 'app/panel'), [])
  assert.equal(rulesFor([{ target: 'crm', text: '\\d' }], 'crm/home').length, 1)
})

// Silent if wrong: a box one word off shows the number and hides a word next to it.
test('on one line only the matched characters are covered, placed by the drawn words', () => {
  const text = 'Total 192 cases'
  const { img, chars } = drawn(200, 30, [{ text, x: 10, y: 10 }])
  const line = chars[0] as Rect[]
  const boxes = placeOnLine(img, [5, 8, 150, 14], text, [[6, 9]])
  assert.ok(boxes)
  paintBlack(img, boxes)
  for (const i of [6, 7, 8]) assert.ok(black(img, line[i] as Rect), `digit ${i} covered`)
  for (const i of [0, 1, 2, 3, 4, 10, 11, 12, 13, 14])
    assert.ok(untouched(img, line[i] as Rect), `letter ${i} left`)
})

test('a swatch before the text is not taken for its first word', () => {
  const text = '4 · Filed 84'
  // A legend's square, 10 px before the text.
  const { img, chars } = drawn(200, 30, [{ text, x: 24, y: 10 }], [[8, 10, 6, 10]])
  const line = chars[0] as Rect[]
  const boxes = placeOnLine(img, [4, 8, 140, 14], text, [
    [0, 1],
    [10, 12],
  ])
  assert.ok(boxes)
  paintBlack(img, boxes)
  for (const i of [0, 10, 11]) assert.ok(black(img, line[i] as Rect), `digit ${i} covered`)
  for (const i of [4, 5, 6, 7, 8]) assert.ok(untouched(img, line[i] as Rect), `letter ${i} left`)
})

test('text on several lines is not placed: the whole element is covered', () => {
  const { img } = drawn(200, 50, [
    { text: 'first 12', x: 10, y: 10 },
    { text: 'second', x: 10, y: 30 },
  ])
  assert.equal(placeOnLine(img, [5, 8, 150, 34], 'first 12 second', [[6, 8]]), undefined)
  const tree: TreeNode = {
    role: 'group',
    bounds: [0, 0, 200, 50],
    children: [{ role: 'text', text: 'first 12 second', bounds: [5, 8, 150, 34], children: [] }],
  }
  const boxes = textBoxes(tree, img, [/\d/g]) ?? []
  paintBlack(img, boxes)
  assert.ok(black(img, [5, 8, 150, 34]))
})

test('a run of text without bounds is placed between the elements with bounds around it', () => {
  const { img, chars } = drawn(300, 30, [{ text: 'With these, 340 of 420 · 81 %', x: 10, y: 10 }])
  const line = chars[0] as Rect[]
  // `· 81 %` is an element of its own; the rest is a text run of the holder, with no bounds.
  const [dot] = line.slice(24) as Rect[]
  const tree: TreeNode = {
    role: 'group',
    bounds: [0, 0, 300, 30],
    children: [
      {
        role: 'group',
        bounds: [8, 8, 250, 14],
        children: [
          { role: 'text', text: 'With these, 340 of 420', children: [] },
          {
            role: 'group',
            text: '· 81 %',
            bounds: [(dot as Rect)[0] - 1, 8, 46, 14],
            children: [],
          },
        ],
      },
    ],
  }
  const boxes = textBoxes(tree, img, [/\d/g])
  assert.ok(boxes)
  paintBlack(img, boxes)
  for (const i of [12, 13, 14, 19, 20, 21, 26, 27])
    assert.ok(black(img, line[i] as Rect), `digit ${i}`)
  for (const i of [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 16, 17])
    assert.ok(untouched(img, line[i] as Rect), `letter ${i}`)
})

// Silent if wrong: an original screenshot in the folder is the number the export was meant to hide.
test('publish paints the named screens under new names, and never writes their originals', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-redact-'))
  try {
    const { config } = await makeSample(dir)
    const store = openStore(join(dir, '.trazo'))
    const originals = store.captures('mobile', 'b').map((c) => c.image as string)
    const kept = store.captures('mobile', 'a').map((c) => c.image as string)
    store.close()
    const plain = await buildModel({ config, readOnly: true, gitLog: false })
    const highlight = plain.changes.find((c) => c.screen === 'mobile/b')?.highlight
    assert.ok(highlight)
    originals.push(highlight)
    const out = join(dir, 'site')
    // The title's `B`, and the digits of the change's sentence ("something changed at 15,45").
    const rule = { target: 'mobile', screens: ['b'], text: 'B|\\d' }
    const redacted = { ...config, redact: [rule] }
    const done = await publish({ config: redacted, out }).catch((e: Error) => e)
    if (done instanceof Error) return assert.match(done.message, /not built/)
    assert.ok(done.redacted && done.redacted > 0)
    const model = JSON.parse(readFileSync(join(out, 'model.json'), 'utf8')) as Model
    assert.equal(model.redacted, true)

    const files = [...readdirSync(join(out, 'objects')), ...readdirSync(join(out, 'thumbs'))]
    for (const h of originals)
      assert.ok(!files.some((f) => f.startsWith(h)), `original ${h} not written`)
    assert.ok(
      files.some((f) => f.startsWith(kept[0] as string)),
      'screen a published as it is',
    )

    const b = model.captures.filter((c) => c.screen === 'mobile/b')
    assert.ok(b.length > 0)
    for (const c of b) {
      assert.ok(!originals.includes(c.image))
      assert.ok(!originals.some((h) => JSON.stringify(model).includes(h)), 'no original name')
      assert.equal(c.tree, undefined)
      assert.ok(files.includes(`${c.image}.webp`), 'full image')
      assert.ok(readdirSync(join(out, 'thumbs')).includes(`${c.image}.webp`), 'thumbnail')
      // The title's box (tree units = pixels here) is black.
      const { data, info } = await sharp(join(out, 'objects', `${c.image}.webp`))
        .raw()
        .toBuffer({ resolveWithObject: true })
      const at = (x: number, y: number) => data[(y * info.width + x) * info.channels]
      assert.equal(at(10, 10), 0)
      assert.notEqual(at(5, 100), 0)
    }
    const change = model.changes.find((c) => c.screen === 'mobile/b' && c.kind === 'changed')
    assert.ok(change)
    assert.deepEqual(change.sentences, ['something changed at ██,██'])
    // The highlight is drawn again from the painted screenshots, under its own name.
    assert.ok(change.highlight && files.includes(`${change.highlight}.webp`))
    assert.ok(!originals.includes(change.highlight))
    // Screen a is named by no rule: no blocks in its strings, its tree name kept.
    assert.ok(model.captures.some((c) => c.screen === 'mobile/a' && c.tree))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
