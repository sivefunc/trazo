import assert from 'node:assert/strict'
import { test } from 'node:test'
import { UsageError } from '../src/output.ts'
import { parseShotArgs } from '../src/shot.ts'

test('shot takes a view, a PNG to write and a width', () => {
  const a = parseShotArgs(['map?whole', '--out', 'out/map.png', '--width', '1440'], '/work')
  assert.equal(a.view, '#map?whole')
  assert.equal(a.out, '/work/out/map.png')
  assert.equal(a.width, 1440)
  assert.equal(a.json, false)
  // The view can be written as the address shows it; the width defaults to 1280.
  for (const v of ['#review', '/#review', 'review'])
    assert.equal(parseShotArgs([v, '--out', 'r.png'], '/w').view, '#review')
  assert.equal(parseShotArgs(['review', '--out', 'r.png'], '/w').width, 1280)
  const e = parseShotArgs(
    ['screen?screen=mobile/home', '--out', '/tmp/s.png', '--env', 'local', '--json'],
    '/w',
  )
  assert.deepEqual(
    [e.view, e.out, e.env, e.json],
    ['#screen?screen=mobile/home', '/tmp/s.png', 'local', true],
  )
})

test('shot refuses what it cannot picture', () => {
  const bad = (args: string[], says: RegExp) =>
    assert.throws(
      () => parseShotArgs(args, '/w'),
      (e: unknown) => e instanceof UsageError && says.test(e.message),
    )
  bad(['--out', 'a.png'], /Name one view/)
  bad(['map', 'review', '--out', 'a.png'], /Name one view/)
  bad(['nowhere', '--out', 'a.png'], /no view `nowhere`/)
  bad(['map'], /--out/)
  bad(['map', '--out', 'a.jpg'], /\.png/)
  bad(['map', '--out', 'a.png', '--width', 'wide'], /--width/)
  bad(['map', '--out', 'a.png', '--width', '100'], /320 to 3840/)
  bad(['map', '--out', 'a.png', '--upload'], /Unknown option/)
})
