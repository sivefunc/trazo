import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Model } from '../src/model/types.ts'
import { previewTags } from '../src/server/publish.ts'

const model = {
  targets: [
    { name: 'app', kind: 'app', title: 'app' },
    { name: 'api', kind: 'backend', title: 'api' },
    { name: 'a<b>"c', kind: 'site', title: 'a<b>"c' },
  ],
  screens: [{}, {}],
  flows: [{}],
  runs: [{ started: '2026-12-17T10:00:00.000Z' }],
} as unknown as Model

// Silent if wrong: a chat app shows no picture for a relative address, and a quote breaks the page's head.
test('link preview tags: an absolute picture address, and text escaped', () => {
  const tags = previewTags(model, 'https://example.org/trazo')
  assert.match(tags, /property="og:image" content="https:\/\/example\.org\/trazo\/preview\.jpg"/)
  assert.match(tags, /property="og:url" content="https:\/\/example\.org\/trazo\/"/)
  assert.match(tags, /og:title" content="Trazo: app, a&lt;b&gt;&quot;c"/)
  assert.match(tags, /2 screens in 1 flows, last run on 2026-12-17/)
  assert.match(tags, /twitter:card" content="summary_large_image"/)
  const bare = previewTags(model)
  assert.doesNotMatch(bare, /og:image/)
  assert.match(bare, /twitter:card" content="summary"/)
})
