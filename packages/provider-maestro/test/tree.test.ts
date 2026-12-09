// Fixtures: `inspect_screen` answers saved on an iOS simulator and an
// Android emulator, with the testIDs it found on each platform (`*-ids-seen.json`).

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { type ElementNode, findBy, textOf } from '@trazo/provider-api'
import { normalize, parseBounds } from '../src/tree.ts'

const dir = new URL('fixtures/', import.meta.url)
const read = (name: string) => readFileSync(new URL(name, dir), 'utf8')

const ids = (n: ElementNode): string[] => [...(n.id ? [n.id] : []), ...n.children.flatMap(ids)]

function rawIds(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(rawIds)
  if (v === null || typeof v !== 'object') return []
  const o = v as Record<string, unknown>
  return [...(typeof o.rid === 'string' && o.rid !== '' ? [o.rid] : []), ...rawIds(o.c)]
}

for (const platform of ['ios', 'android'] as const) {
  test(`${platform}: the sent screen has sent-id with the text 1001`, () => {
    const tree = normalize(read(`${platform}-inspect-sent.json`))
    const node = findBy(tree, { id: 'sent-id' })
    assert.ok(node, 'sent-id is in the tree')
    assert.equal(textOf(node), '1001')
    // Found by its text too: iOS has it in `a11y`, Android in `txt`.
    assert.ok(findBy(tree, 'Your request number is'))
  })

  test(`${platform}: every testID the trial saw survives collapse`, () => {
    const files = readdirSync(dir).filter((f) => f.startsWith(`${platform}-inspect-`))
    const seen = new Set<string>()
    for (const file of files) {
      const text = read(file)
      const kept = new Set(ids(normalize(text)))
      for (const id of rawIds(JSON.parse(text).elements)) {
        assert.ok(kept.has(id), `${id} in ${file}`)
        seen.add(id)
      }
    }
    const { idsSeen } = JSON.parse(read(`${platform}-ids-seen.json`)) as { idsSeen: string[] }
    for (const id of idsSeen) assert.ok(seen.has(id), id)
  })
}

test('ios: a radio row whose txt is only its state is named by its label', () => {
  // As Maestro answers for a React Native Pressable with role radio and an accessibility label.
  const row = {
    b: '[17,523][384,575]',
    txt: 'radio button, unchecked',
    val: 'radio button, unchecked',
    a11y: 'Yes',
    rid: 'choice',
  }
  const ios = findBy(normalize({ ui_schema: { platform: 'ios' }, elements: { c: [row] } }), {
    id: 'choice',
  })
  assert.ok(ios)
  assert.equal(textOf(ios), 'Yes')
  // Android keeps txt first: there txt is what the screen shows.
  const android = findBy(
    normalize({ ui_schema: { platform: 'android' }, elements: { c: [row] } }),
    { id: 'choice' },
  )
  assert.ok(android)
  assert.equal(textOf(android), 'radio button, unchecked')
})

test('android: roles come from the class; bounds become x, y, width, height', () => {
  const tree = normalize(read('android-inspect-sent.json'))
  assert.equal(findBy(tree, { id: 'sent-my-requests' })?.role, 'button')
  assert.equal(findBy(tree, { id: 'sent-id' })?.role, 'text')
  assert.deepEqual(findBy(tree, { id: 'sent-id' })?.bounds, [63, 581, 954, 51])
  assert.deepEqual(parseBounds('[0,0][402,874]'), [0, 0, 402, 874])
})
