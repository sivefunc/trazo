import assert from 'node:assert/strict'
import { test } from 'node:test'
import { impossiblePath } from '../src/guard.ts'

// Silent if wrong: a page that only says "does not exist" trusted as the real one, or a guard that
// never runs because the parameter went unseen.
test('a path with a number, a UUID or a query value has a parameter; a plain path has none', () => {
  assert.deepEqual(impossiblePath('/requests/1001?tab=files'), {
    path: '/requests/999999999?tab=files',
    route: '/requests/:n?tab=',
  })
  assert.equal(impossiblePath('/requests/new/abc'), undefined)
  assert.equal(impossiblePath('/login'), undefined)
  assert.deepEqual(impossiblePath('/a/3f2b8c1e-9d4a-4b6f-8e2a-1c5d7f9e0b3a'), {
    path: '/a/00000000-0000-0000-0000-000000000000',
    route: '/a/:uuid',
  })
  // A query value is the parameter when the path has no id.
  assert.deepEqual(impossiblePath('/search?q=window'), {
    path: '/search?q=999999999',
    route: '/search?q=',
  })
  // The route does not depend on the id, so the guard runs once for every request page.
  assert.equal(impossiblePath('/requests/52?tab=files')?.route, '/requests/:n?tab=')
})
