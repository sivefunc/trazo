// The reason a tap could not happen, kept from Playwright's call log: a defect here shows as a
// failed step that says only «Timeout 15000ms exceeded» and nothing about what covered the element.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { whyNot } from '../src/index.ts'

const TIMEOUT = `locator.click: Timeout 15000ms exceeded.
Call log:
  - waiting for getByTestId('fila').and(locator('trazo-on-screen=*')).filter({ visible: true }).first()
    - locator resolved to <div tabindex="0" data-testid="fila">…</div>
  - attempting click action
    2 × waiting for element to be visible, enabled and stable
      - element is visible, enabled and stable
      - scrolling into view if needed
      - done scrolling
      - <div class="r-1p0dtai">…</div> intercepts pointer events
    - retrying click action
      - <div class="r-1p0dtai">…</div> intercepts pointer events`

test('the covering element is kept, once, after the first line', () => {
  assert.equal(whyNot(new Error(TIMEOUT)), '\n  <div class="r-1p0dtai">…</div> intercepts pointer events')
})

test('a call log that says nothing telling, or none, adds nothing', () => {
  assert.equal(whyNot(new Error('locator.click: Timeout 15000ms exceeded.\nCall log:\n  - waiting for x')), '')
  assert.equal(whyNot(new Error('net::ERR_CONNECTION_REFUSED')), '')
})
