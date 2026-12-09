import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResolvedStep } from '@trazo/format'
import { parse } from 'yaml'
import {
  ANSWER_OPEN_IN,
  commandsYaml,
  compileStep,
  escapeRegExp,
  PAUSE_ID,
  type Piece,
} from '../src/compile.ts'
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

test('type taps the field, erases what it shows, then types', () => {
  const pieces = compileStep(
    step({ do: [{ type: { into: { id: 'login-name' }, text: 'Ana' } }] }),
    android,
  )
  // The erase is its own piece: the provider counts what the field shows before it erases.
  assert.deepEqual(
    pieces.map((p) => p.kind),
    ['run', 'erase', 'run'],
  )
  assert.deepEqual(pieces[1], {
    kind: 'erase',
    what: 'action 1, type #login-name',
    of: { id: 'login-name' },
  })
  assert.deepEqual(commands(pieces), [{ tapOn: { id: 'login-name' } }, { inputText: 'Ana' }])
  // A replay file cannot read the screen: it erases the fixed count (alone, eraseText erases 50).
  const yaml = replayFlow(
    'dev.example',
    [[step({ do: [{ type: { into: { id: 'login-name' }, text: 'Ana' } }] })]],
    android,
  )
  assert.deepEqual(parse(yaml.split('---\n')[1] ?? '').slice(1), [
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

test('open drops the leading slash; expect.text is read, not compiled', () => {
  const pieces = compileStep(
    step({ open: '/requests/1001', expect: [{ text: { of: { id: 'sent-id' }, equals: '1001' } }] }),
    ios,
  )
  assert.deepEqual(commands(pieces), [{ openLink: 'example://requests/1001' }, ANSWER_OPEN_IN])
  assert.equal(pieces[1]?.kind, 'read')
})

test('open on iOS answers «Open in …?» when it shows; Android has no such alert', () => {
  const cmds = commands(compileStep(step({ open: '/requests/1001' }), ios))
  const answer = cmds[1]
  assert.ok(
    typeof answer === 'object' && 'runFlow' in answer,
    'the answer runs only when the alert shows',
  )
  const when = (answer.runFlow as { when: { visible: string } }).when.visible
  const alert = new RegExp(`^(?:${when})$`, 'i')
  assert.ok(alert.test('Open in “Example”?'))
  assert.ok(alert.test('¿Abrir en “Example”?'))
  assert.equal(alert.test('Open'), false)
  assert.deepEqual(commands(compileStep(step({ open: '/requests/1001' }), android)), [
    { openLink: 'example://requests/1001' },
  ])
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
  const pieces = compileStep(
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the text a person types holds ${ on purpose.
    step({ index: 1, do: [{ type: { into: { id: 'note' }, text: 'Total ${1+1} and ${x}' } }] }),
    android,
  )
  assert.deepEqual(commands(pieces), [
    { tapOn: { id: 'note' } },
    { inputText: 'Total $' },
    { inputText: '{1+1} and $' },
    { inputText: '{x}' },
  ])
  const plain = compileStep(
    step({ index: 1, do: [{ type: { into: 'Name', text: 'Ana $5' } }] }),
    android,
  )
  assert.deepEqual(commands(plain), [{ tapOn: 'Name' }, { inputText: 'Ana $5' }])
})

test('upload on iOS: add a fresh copy, open the picker, tap the newest photo', () => {
  const ctx = {
    ...ios,
    configDir: '/project',
    media: (f: string) => `/run/media/1-${f.split('/').pop()}`,
  }
  const pieces = compileStep(
    step({ do: [{ upload: { into: { id: 'photos-add' }, file: 'mobile/fixtures/window.png' } }] }),
    ctx,
  )
  assert.deepEqual(
    pieces.map((p) => (p.kind === 'run' ? [p.what, p.commands, p.hint !== undefined] : [])),
    [
      [
        'action 1, upload #photos-add, add the photo',
        [{ addMedia: ['/run/media/1-window.png'] }],
        false,
      ],
      ['action 1, upload #photos-add, open the picker', [{ tapOn: { id: 'photos-add' } }], false],
      [
        'action 1, upload #photos-add, pick the photo',
        [{ tapOn: { id: 'PXGGridLayout-Info', index: 0 } }],
        true,
      ],
    ],
  )
})

test('upload on Android: waits for the photo in the picker, then the newest "Photo taken on" photo and Done', () => {
  const pieces = compileStep(
    step({ do: [{ upload: { into: { id: 'photos-add', text: 'Add photo' }, file: 'a.png' } }] }),
    { ...android, configDir: '/project' },
  )
  // Without a fresh copy (the replay), the file is the config's.
  assert.deepEqual(pieces[0]?.kind === 'run' && pieces[0].commands, [
    { addMedia: ['/project/a.png'] },
  ])
  // The tap on `into` keeps its text fallback.
  assert.deepEqual(pieces[1]?.kind === 'run' && pieces[1].fallback, [{ tapOn: 'Add photo' }])
  // Then the wait for the new photo in the picker, by the copy's name.
  const wait = pieces[2]
  assert.equal(wait?.kind, 'picker')
  assert.equal(wait?.kind === 'picker' && wait.file, '/project/a.png')
  const pick = pieces[3]
  assert.deepEqual(pick?.kind === 'run' && pick.commands, [
    { tapOn: { text: 'Photo taken on .*', index: 0 } },
    { tapOn: 'Done' },
  ])
  assert.match(pick?.kind === 'run' ? (pick.hint ?? '') : '', /device language must be English/)
  assert.equal(pieces.length, 4)
})

test('the replay adds the media and picks it; on iOS it says how to rerun it by hand', () => {
  const up = step({ do: [{ upload: { into: { id: 'photos-add' }, file: 'a.png' } }] })
  const iosYaml = replayFlow('dev.example', [[up]], { ...ios, configDir: '/project' })
  assert.match(iosYaml, /^# The photo picker takes the newest photo/)
  assert.deepEqual(parse(iosYaml.split('---\n')[1] ?? '').slice(1), [
    { addMedia: ['/project/a.png'] },
    { tapOn: { id: 'photos-add' } },
    { tapOn: { id: 'PXGGridLayout-Info', index: 0 } },
  ])
  const androidYaml = replayFlow('dev.example', [[up]], { ...android, configDir: '/project' })
  assert.match(androidYaml, /^appId: dev.example/)
  assert.deepEqual(parse(androidYaml.split('---\n')[1] ?? '').slice(-2), [
    { tapOn: { text: 'Photo taken on .*', index: 0 } },
    { tapOn: 'Done' },
  ])
})

test('a pause waits, optionally, for an id no screen has', () => {
  const cmds = commands(compileStep(step({ do: [{ wait: { ms: 31000 } }] }), ios))
  assert.deepEqual(cmds, [
    { extendedWaitUntil: { visible: { id: PAUSE_ID }, timeout: 31000, optional: true } },
  ])
})
