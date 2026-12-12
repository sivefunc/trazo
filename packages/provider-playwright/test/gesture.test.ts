// The web's long press and swipe (spec 6.2) without a browser: the swipe's end points, and the
// replay script's calls.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResolvedStep } from '@trazo/format'
import { swipeEnd } from '../src/gesture.ts'
import { replayScript } from '../src/replay.ts'

// Silent if wrong: a swipe that stops short of a handler's threshold does nothing, with no error.
test('a swipe ends at 90 % or 10 % of a 390 × 844 viewport, as Maestro on a phone', () => {
  const vp = { width: 390, height: 844 }
  const from = { x: 195, y: 300 }
  assert.deepEqual(swipeEnd(from, 'right', vp), { x: 351, y: 300 })
  assert.deepEqual(swipeEnd(from, 'left', vp), { x: 39, y: 300 })
  assert.deepEqual(swipeEnd(from, 'down', vp), { x: 195, y: 759.6 })
  assert.deepEqual(swipeEnd(from, 'up', vp), { x: 195, y: 84.4 })
})

test('the replay script holds through the password rule and swipes with the same end points', () => {
  const at = { file: 'g.flow.yaml', line: 1, col: 1 }
  const steps: ResolvedStep[] = [
    {
      on: 'app',
      flow: 'g',
      index: 1,
      at,
      do: [
        { longPress: { id: 'row-1' } },
        { longPress: { on: { id: 'record' }, hold: 4000 } },
        { swipe: { on: { id: 'message-4' }, direction: 'right' } },
        { swipe: 'left' },
        { swipe: 'up' },
      ],
    },
  ]
  const script = replayScript([steps], {
    target: 'app',
    base: 'http://127.0.0.1:1',
    viewport: { width: 390, height: 844 },
    mobile: true,
    configDir: '/tmp',
  })
  const body = script.slice(script.indexOf('\ntry {'))
  assert.match(body, /await tapOn\(byId\("row-1"\), 1000\)/)
  // `hold` is how long the button stays down: a recorder measures it.
  assert.match(body, /await tapOn\(byId\("record"\), 4000\)/)
  assert.match(body, /await swipe\(byId\("message-4"\), "right"\)/)
  assert.match(body, /await swipe\(null, "left"\)/)
  // A mouse drag selects the text it crosses; the swipe clears it, so the capture shows no selection.
  assert.match(
    script,
    /await page\.mouse\.up\(\)\n\s+await page\.evaluate\(\(\) => window\.getSelection\(\)\?\.removeAllRanges\(\)\)/,
  )
  // A bare swipe up scrolls the page down with the wheel: a mouse drag would select text instead.
  assert.match(body, /await page\.mouse\.wheel\(0, 675\)/)
  assert.doesNotMatch(body, /swipe\(null, "up"\)/)
  // The script's own copy of the end points is the provider's.
  const end = new Function(
    `${script.match(/const swipeEnd = [\s\S]*?\n\}/)?.[0]}\nreturn swipeEnd`,
  )()
  assert.deepEqual(end({ x: 195, y: 300 }, 'right', { width: 390, height: 844 }), {
    x: 351,
    y: 300,
  })
})

test('the replay script marks a capture: false step', () => {
  const at = { file: 'c.flow.yaml', line: 1, col: 1 }
  const script = replayScript(
    [[{ on: 'app', flow: 'c', index: 2, at, capture: false, do: [{ tap: 'Pick' }] }]],
    {
      target: 'app',
      base: 'http://127.0.0.1:1',
      viewport: { width: 390, height: 844 },
      mobile: true,
      configDir: '/tmp',
    },
  )
  const lines = script.split('\n').map((l) => l.trim())
  const i = lines.indexOf('// c, step 2')
  assert.equal(
    lines[i + 1],
    "// capture: false: the run read and kept nothing of this step's screen.",
  )
})
