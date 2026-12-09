// Fixtures: `inspect_screen` answers saved on an iOS simulator and an
// Android emulator, with the testIDs it found on each platform (`*-ids-seen.json`).

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { type ElementNode, findBy, textOf } from '@trazo/provider-api'
import { eraseCount, normalize, parseBounds } from '../src/tree.ts'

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

test('eraseCount: what the field shows, its hint or its text, inside it too; none without an id', () => {
  const answer = (platform: string, elements: unknown) =>
    JSON.stringify({ ui_schema: { platform }, elements })
  // Android shows an empty field's hint in `txt`: erasing it is harmless.
  const hint = answer('android', [
    { rid: 'name', cls: 'android.widget.EditText', txt: 'Your name' },
  ])
  assert.equal(eraseCount(hint, { id: 'name' }), 9)
  // iOS: the label in `a11y`, the typed text in `val`; the longer one counts.
  const typed = answer('ios', [{ rid: 'note', a11y: 'Note', val: 'A long note typed before' }])
  assert.equal(eraseCount(typed, { id: 'note' }), 24)
  // A code field: boxes with one digit each, the hidden input with the whole code inside.
  const code = answer('android', [
    {
      rid: 'code',
      c: [{ txt: '1' }, { txt: '2' }, { cls: 'android.widget.EditText', txt: '1234' }],
    },
  ])
  assert.equal(eraseCount(code, { id: 'code' }), 4)
  assert.equal(eraseCount(answer('ios', [{ rid: 'empty' }]), { id: 'empty' }), 0)
  // Not found by id, or named by text: the caller erases its fixed count.
  assert.equal(eraseCount(hint, { id: 'other' }), undefined)
  assert.equal(eraseCount(hint, 'Your name'), undefined)
  assert.equal(eraseCount(hint, { id: 'other', text: 'Your name' }), undefined)
})

test('ios: a labeled element is text whether or not it holds an empty child', () => {
  const role = (c: unknown[]) =>
    findBy(
      normalize(
        JSON.stringify({
          ui_schema: { platform: 'ios' },
          elements: [{ a11y: 'Next', b: '[185,527][368,575]', c }],
        }),
      ),
      'Next',
    )?.role
  assert.equal(role([]), 'text')
  assert.equal(role([{ b: '[190,530][200,540]' }]), 'text')
  // A child that says something keeps it a group.
  assert.equal(role([{ a11y: 'Arrow' }]), 'group')
})
