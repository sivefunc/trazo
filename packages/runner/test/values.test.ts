// biome-ignore-all lint/suspicious/noTemplateCurlyInString: flow files write values as ${name}, in plain strings.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResolvedStep } from '@trazo/format'
import {
  asValue,
  atPath,
  fillStep,
  maskText,
  savers,
  substitute,
  ValueError,
} from '../src/values.ts'

const at = { file: 'x.flow.yaml', line: 3, col: 5 }

test('fills values inside nested objects and arrays, and leaves the rest alone', () => {
  const body = {
    path: '/requests/${requestId}/office',
    body: { ids: ['${requestId}', 'x-${name}'], n: 3, ok: true, none: null },
  }
  assert.deepEqual(substitute(body, { requestId: '1001', name: 'Ana' }), {
    path: '/requests/1001/office',
    body: { ids: ['1001', 'x-Ana'], n: 3, ok: true, none: null },
  })
})

test('an unknown or empty value fails with its name and the step that saves it', () => {
  const steps: ResolvedStep[] = [
    { on: 'api', flow: 'f', index: 11, at },
    { on: 'mobile', flow: 'f', index: 12, at, save: { requestId: { textOf: { id: 'sent-id' } } } },
    { on: 'backoffice', flow: 'f', index: 13, at, open: '/requests/${requestId}' },
  ]
  const saved = savers(steps)
  const third = steps[2] as ResolvedStep
  assert.throws(
    () => fillStep(third, { requestId: '' }, saved),
    (e: unknown) =>
      e instanceof ValueError &&
      e.message === 'The value `requestId` is empty; the step that saves it is step 12.',
  )
  assert.throws(
    () => fillStep(third, {}, saved),
    /The value `requestId` is not saved yet; the step that saves it is step 12\./,
  )
  assert.throws(() => substitute('${other}', {}, saved), /`other`.*no step of this flow saves it/)
  const filled = fillStep(third, { requestId: '1001' }, saved)
  assert.equal(filled.open, '/requests/1001')
  assert.equal(filled.at, at) // the position is kept as it is
})

test('a dot path reaches into arrays; a missing part is undefined', () => {
  const json = { items: [{ id: 1001 }, { id: 1002 }], name: 'Ana' }
  assert.equal(asValue(atPath(json, 'items.0.id')), '1001')
  assert.equal(asValue(atPath(json, 'items.1.id')), '1002')
  assert.equal(asValue(atPath(json, 'name')), 'Ana')
  assert.equal(atPath(json, 'items.2.id'), undefined)
  assert.equal(atPath(json, 'name.first'), undefined)
})

test('a secret is hidden raw, JSON-escaped and URL-encoded', () => {
  const secrets = new Map([['staff@example.test', 'STAFF_EMAIL']])
  assert.equal(
    maskText(
      'as=staff@example.test url=/s?u=staff%40example.test low=staff%40example.test',
      secrets,
    ),
    'as=<secret STAFF_EMAIL> url=/s?u=<secret STAFF_EMAIL> low=<secret STAFF_EMAIL>',
  )
  const slashes = new Map([['a/b c&d', 'PATHY']])
  assert.equal(
    maskText('q=a%2Fb%20c%26d and q=a%2fb%20c%26d', slashes),
    'q=<secret PATHY> and q=<secret PATHY>',
  )
})
