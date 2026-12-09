import assert from 'node:assert/strict'
import { test } from 'node:test'
import { impossiblePath } from '../src/guard.ts'

// Silent if wrong: a page that only says "does not exist" trusted as the real one, or a guard that
// never runs because the parameter went unseen.
test('a path or query value that is a number or a UUID is a parameter; anything else is not', () => {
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
  // A plain query value is not a parameter: a page that ignores it would read not-found.
  assert.equal(impossiblePath('/search?q=window'), undefined)
  assert.equal(impossiblePath('/login?next=%2Fhome'), undefined)
  assert.equal(impossiblePath('/inbox?tab=new'), undefined)
  // A query value that is an id is one.
  assert.deepEqual(impossiblePath('/inbox?item=52&tab=new'), {
    path: '/inbox?item=999999999&tab=new',
    route: '/inbox?item=&tab=',
  })
  // The route does not depend on the id, so the guard runs once for every request page.
  assert.equal(impossiblePath('/requests/52?tab=files')?.route, '/requests/:n?tab=')
})
