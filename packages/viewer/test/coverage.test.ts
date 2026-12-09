import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { expoRouterRoutes, pathUnder, routeMatches, routeOf } from '../src/model/coverage.ts'

// Silent if wrong: a reached route drawn gray, or an unreached one drawn as reached.
test('a route with a parameter matches one segment there, and nothing shorter or longer', () => {
  const file = '(tabs)/requests/[id]'
  assert.equal(routeOf(`${file}.tsx`), '/requests/[id]')
  assert.equal(routeMatches(file, '/requests/1001'), true)
  assert.equal(routeMatches(file, '/requests'), false)
  assert.equal(routeMatches(file, '/requests/1001/chat'), false)
  assert.equal(routeMatches('/requests/[id]', '/requests/1001?tab=files'), true)
  assert.equal(routeMatches('/requests/[id]/chat', '/requests/1001/chat'), true)
  assert.equal(routeMatches('/', '/'), true)
  assert.equal(routeMatches('/', '/home'), false)
  assert.equal(routeMatches('/docs/[...rest]', '/docs/a/b'), true)
  assert.equal(routeMatches('/docs/[...rest]', '/docs'), false)
})

// Silent if wrong: a route drawn gray forever, since no URL is `/home.web` or `/api/hello+api`.
test('a platform file is its plain route, and an API route is none', () => {
  assert.equal(routeOf('(tabs)/home.web.tsx'), '/home')
  assert.equal(routeOf('(tabs)/home.ios.tsx'), '/home')
  assert.equal(routeOf('index.native.tsx'), '/')
  assert.equal(routeOf('api/hello+api.ts'), undefined)
})

test('the reader drops groups and index, keeps parameters, and skips layouts and + files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trazo-routes-'))
  try {
    for (const f of [
      '_layout.tsx',
      '+not-found.tsx',
      'index.tsx',
      '(tabs)/_layout.tsx',
      '(tabs)/home.tsx',
      'requests/[id]/index.tsx',
      'requests/[id]/chat.tsx',
      'types.d.ts',
    ]) {
      mkdirSync(dirname(join(dir, f)), { recursive: true })
      writeFileSync(join(dir, f), 'export default null\n')
    }
    assert.deepEqual(expoRouterRoutes(dir), ['/', '/home', '/requests/[id]', '/requests/[id]/chat'])
    assert.deepEqual(expoRouterRoutes(join(dir, 'missing')), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a step's URL is read as a path under the app's web build", () => {
  assert.equal(
    pathUnder('http://127.0.0.1:8081/requests/1001', 'http://127.0.0.1:8081'),
    '/requests/1001',
  )
  assert.equal(pathUnder('http://127.0.0.1:8081/', 'http://127.0.0.1:8081/'), '/')
  assert.equal(pathUnder('http://other.test/a?b=1', 'http://127.0.0.1:8081'), '/a?b=1')
})
