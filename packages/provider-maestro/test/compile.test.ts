import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResolvedStep } from '@trazo/format'
import { parse } from 'yaml'
import { commandsYaml, compileStep, escapeRegExp, type Piece } from '../src/compile.ts'
import { replayFlow } from '../src/replay.ts'

const at = { file: 'x.flow.yaml', line: 1, col: 1 }
const step = (s: Partial<ResolvedStep>): ResolvedStep => ({
  on: 'app',
  flow: 'x',
  index: 1,
  at,
  ...s,
})
const commands = (pieces: Piece[]) => pieces.flatMap((p) => (p.kind === 'run' ? p.commands : []))
const ios = { platform: 'ios', scheme: 'example' } as const
const android = { platform: 'android', scheme: 'example' } as const

test('text with regex characters matches only itself, as Maestro reads it', () => {
  for (const text of ['Are you already registered?', '#1001 · Repair', '$5 (approx.)']) {
    // Maestro matches the whole text, ignoring case.
    const re = new RegExp(`^(?:${escapeRegExp(text)})$`, 'i')
    assert.ok(re.test(text), text)
  }
  assert.equal(escapeRegExp('$5 (approx.)'), '\\$5 \\(approx\\.\\)')
  // Unescaped, "?" makes the "d" optional and "." matches any character.
  assert.equal(/^Are you already registered\?$/i.test('Are you already registere'), false)

  const cmds = commands(compileStep(step({ do: [{ tap: 'Are you already registered?' }] }), ios))
  assert.deepEqual(cmds, [{ tapOn: 'Are you already registered\\?' }])
  // The escape survives the YAML that goes to `run`.
  assert.deepEqual(parse(commandsYaml(cmds)), [{ tapOn: 'Are you already registered\\?' }])
  const hash = commands(compileStep(step({ expect: [{ visible: '#1001 · Repair' }] }), ios))
  assert.deepEqual(parse(commandsYaml(hash)), [
    { extendedWaitUntil: { visible: '#1001 · Repair', timeout: 15000 } },
  ])
})

test('type taps the field, erases it, then types', () => {
  const cmds = commands(
    compileStep(step({ do: [{ type: { into: { id: 'login-name' }, text: 'Ana' } }] }), android),
  )
  // eraseText is given a count: alone it erases only 50 characters.
  assert.deepEqual(cmds, [
    { tapOn: { id: 'login-name' } },
    { eraseText: { charactersToErase: 500 } },
    { inputText: 'Ana' },
  ])
})

test('back is a key on Android and the header button on iOS', () => {
  assert.deepEqual(commands(compileStep(step({ do: ['back'] }), android)), ['back'])
  assert.deepEqual(commands(compileStep(step({ do: [{ back: true }] }), ios)), [
    { tapOn: { id: 'BackButton' } },
  ])
})

test('an id with a text fallback compiles to the id, with the text as the retry', () => {
  const [piece] = compileStep(
    step({ do: [{ tap: { id: 'sent-my-requests', text: 'Go to My requests' } }] }),
    android,
  )
  assert.equal(piece?.kind, 'run')
  if (piece?.kind !== 'run') return
  assert.deepEqual(piece.commands, [{ tapOn: { id: 'sent-my-requests' } }])
  assert.deepEqual(piece.fallback, [{ tapOn: 'Go to My requests' }])
})

test('expect.visible with an id and a text also carries the text as its retry', () => {
  const [piece] = compileStep(
    step({ expect: [{ visible: { id: 'request-status', text: 'Approved' } }] }),
    android,
  )
  assert.equal(piece?.kind, 'run')
  if (piece?.kind !== 'run') return
  assert.ok(piece.fallback, 'an expect with { id, text } must have a fallback')
  assert.match(JSON.stringify(piece.fallback), /Approved/)
})

test('open drops the leading slash; expect.text is read, not compiled; upload is refused', () => {
  const pieces = compileStep(
    step({ open: '/requests/1001', expect: [{ text: { of: { id: 'sent-id' }, equals: '1001' } }] }),
    ios,
  )
  assert.deepEqual(commands(pieces), [{ openLink: 'example://requests/1001' }])
  assert.equal(pieces[1]?.kind, 'read')
  assert.throws(
    () =>
      compileStep(step({ do: [{ upload: { into: { id: 'photos-add' }, file: 'a.png' } }] }), ios),
    /Action 1: `upload` is not supported on ios/,
  )
})

test('the replay file relaunches the app at the start of each flow', () => {
  const yaml = replayFlow(
    'dev.example',
    [
      [
        step({ index: 1, do: [{ tap: { id: 'a' } }] }),
        step({ index: 2, do: [{ tap: { id: 'b' } }] }),
      ],
      // A flow whose first step on this target comes late: still a fresh app.
      [step({ flow: 'y', index: 7, do: [{ tap: { id: 'c' } }] })],
    ],
    android,
  )
  const [header, body] = yaml.split('---\n')
  assert.equal(header, 'appId: dev.example\n')
  // Every permission granted up front (spec 6.4), written out rather than left to Maestro's default.
  const launch = {
    launchApp: { appId: 'dev.example', clearState: true, permissions: { all: 'allow' } },
  }
  assert.deepEqual(parse(body ?? ''), [
    launch,
    { tapOn: { id: 'a' } },
    { tapOn: { id: 'b' } },
    launch,
    { tapOn: { id: 'c' } },
  ])
})

test('the replay writes a piece in its text form when the run needed the text', () => {
  const tap = step({ index: 1, do: [{ tap: { id: 'b' } }, { tap: { id: 'a', text: 'Next' } }] })
  const yaml = replayFlow('dev.example', [[tap]], android, (s) =>
    s === tap ? new Set([1]) : undefined,
  )
  assert.deepEqual(parse(yaml.split('---\n')[1] ?? '').slice(1), [
    { tapOn: { id: 'b' } },
    { tapOn: 'Next' },
  ])
})

test('typed text with ${ is cut so Maestro does not run it as JavaScript', () => {
  const [piece] = compileStep(
    step({ index: 1, do: [{ type: { into: { id: 'note' }, text: 'Total ${1+1} and ${x}' } }] }),
    android,
  )
  assert.deepEqual(piece?.kind === 'run' ? piece.commands.slice(2) : [], [
    { inputText: 'Total $' },
    { inputText: '{1+1} and $' },
    { inputText: '{x}' },
  ])
  const [plain] = compileStep(
    step({ index: 1, do: [{ type: { into: 'Name', text: 'Ana $5' } }] }),
    android,
  )
  assert.deepEqual(plain?.kind === 'run' ? plain.commands.slice(2) : [], [{ inputText: 'Ana $5' }])
})
