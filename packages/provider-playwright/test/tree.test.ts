// The web element tree in a real headless Chromium. A defect here is silent in the tree but loud
// in the run: an element the walk drops fails every arrival check on a page that looks right.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type ElementNode, findBy } from '@trazo/provider-api'
import { chromium } from 'playwright'
import { domTree } from '../src/tree.ts'

test('an element inside `display: contents` is in the tree; a hidden one is not', async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    // React Native for Web wraps a whole app in a `display: contents` div.
    await page.setContent(`<!doctype html><title>t</title>
<div id="root"><div style="display: contents"><div>
  <button data-testid="inside">Yes, I have an account</button>
  <div style="display: contents"><p data-testid="nested">Twice wrapped</p></div>
  <div style="display: contents; visibility: hidden"><p data-testid="hidden-child">Not seen</p></div>
  <p data-testid="gone" style="display: none">Gone</p>
</div></div></div>`)
    const tree = await domTree(page)
    const inside = findBy(tree, { id: 'inside' }) as ElementNode | undefined
    assert.ok(inside, 'the button inside the contents wrapper')
    assert.ok(inside.bounds && inside.bounds[2] > 0, 'it keeps its own bounds')
    assert.ok(findBy(tree, { id: 'nested' }), 'two wrappers deep')
    assert.equal(findBy(tree, { id: 'hidden-child' }), undefined, 'visibility: hidden is inherited')
    assert.equal(findBy(tree, { id: 'gone' }), undefined, 'display: none')
  } finally {
    await browser.close()
  }
})
