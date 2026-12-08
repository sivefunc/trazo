import assert from 'node:assert/strict'
import { test } from 'node:test'
import { escapeRegExp, textPattern } from '../src/locate.ts'

test('escapeRegExp makes text with regex characters match only itself', () => {
  for (const text of [
    'Are you already registered?',
    '#1001 · Repair',
    '(optional)',
    '$5 [a-b]/c',
  ]) {
    const re = new RegExp(`^${escapeRegExp(text)}$`)
    assert.ok(re.test(text), text)
  }
  assert.equal(escapeRegExp('Are you already registered?'), 'Are you already registered\\?')
  assert.equal(escapeRegExp('(optional)'), '\\(optional\\)')
  // Unescaped, "?" would make the "d" optional and "(optional)" would match "optional".
  assert.equal(textPattern('Are you already registered?').test('Are you already registere'), false)
  assert.equal(textPattern('(optional)').test('optional'), false)
})

test('textPattern matches the whole text, ignoring case', () => {
  assert.ok(textPattern('#1001 · Repair').test('#1001 · repair'))
  assert.equal(textPattern('Send').test('Send request'), false)
})
