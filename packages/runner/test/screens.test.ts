import assert from 'node:assert/strict'
import { test } from 'node:test'
import { siteScreen } from '../src/screens.ts'

const base = 'http://127.0.0.1:4010/backoffice'

test('a site screen is the path under the base, ids as :id, keeping only modal and tab', () => {
  assert.equal(
    siteScreen('/backoffice/requests/1001?modal=approve&x=1', base),
    'requests/:id?modal=approve',
  )
  assert.equal(siteScreen('/backoffice/inbox?tab=new', base), 'inbox?tab=new')
  assert.equal(
    siteScreen('http://127.0.0.1:4010/backoffice/requests/1001/chat', base),
    'requests/:id/chat',
  )
  assert.equal(siteScreen('/backoffice', base), 'index')
})
