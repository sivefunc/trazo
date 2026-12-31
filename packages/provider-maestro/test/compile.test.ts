import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResolvedStep } from '@trazo/format'
import { parse } from 'yaml'
import {
  ANSWER_OPEN_IN,
  commandsYaml,
  compileStep,
  escapeRegExp,
  filesCellId,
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
  assert.deepEqual(commands(pieces), [{ openLink: 'example://requests/1001' }])
  assert.deepEqual(
    pieces.map((p) => p.kind),
    ['run', 'openIn', 'read'],
  )
})

test('open on iOS answers «Open in …?» when it shows; Android has no such alert', () => {
  const [, openIn] = compileStep(step({ open: '/requests/1001' }), ios)
  assert.ok(openIn?.kind === 'openIn')
  // The run taps when its own read shows the question; the replay keeps Maestro's condition.
  assert.deepEqual(openIn.answer, [{ tapOn: 'Open|Abrir' }])
  assert.deepEqual(openIn.commands, [ANSWER_OPEN_IN])
  const answer = openIn.commands[0]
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
    { tapOn: { text: '(?:Photo|Video) taken on .*', index: 0 } },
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
    { tapOn: { text: '(?:Photo|Video) taken on .*', index: 0 } },
    { tapOn: 'Done' },
  ])
})

const files = (into: { id: string; text?: string }, file: string) =>
  step({ do: [{ upload: { into, file, picker: 'files' } }] })
const shape = (pieces: Piece[]) =>
  pieces.map((p) =>
    p.kind === 'run'
      ? [p.what, p.commands]
      : p.kind === 'place'
        ? [p.what, p.file, ...(p.push === undefined ? [] : [p.push])]
        : [p.kind],
  )

test("a file's cell in the iOS Files picker: its name, a comma and its extension", () => {
  assert.equal(filesCellId('1796876025242-1.png'), '1796876025242-1, png')
  assert.equal(filesCellId('proof.v2.pdf'), 'proof.v2, pdf')
  assert.equal(filesCellId('notes'), 'notes')
  // Documents too (iOS takes any file from On My iPhone; not yet seen on a simulator).
  assert.equal(filesCellId('prueba-a.pdf'), 'prueba-a, pdf')
  assert.equal(filesCellId('prueba-b.docx'), 'prueba-b, docx')
})

// Silent if wrong: a Files picker opened on the list of places, or a cell id unescaped, fails
// only on a simulator left in that state or a name with a dot.
test('upload through the Files picker on iOS: into On My iPhone, open, Browse, the cell by its id', () => {
  const ctx = { ...ios, configDir: '/project', media: () => '/run/media/17-1.png' }
  const pieces = compileStep(files({ id: 'proof-add' }, 'fixtures/proof.png'), ctx)
  const cell = { id: '17-1, png' }
  assert.deepEqual(shape(pieces), [
    ['action 1, upload #proof-add, put the file in On My iPhone', '/run/media/17-1.png'],
    ['action 1, upload #proof-add, open the picker', [{ tapOn: { id: 'proof-add' } }]],
    [
      'action 1, upload #proof-add, pick the file',
      [
        { tapOn: 'Browse' },
        { extendedWaitUntil: { visible: cell, timeout: 5000, optional: true } },
        { runFlow: { when: { notVisible: cell }, commands: [{ tapOn: 'On My iPhone' }] } },
        { extendedWaitUntil: { visible: cell, timeout: 15000 } },
        { tapOn: cell },
      ],
    ],
  ])
  // No addMedia: the photo library is not the Files picker's.
  assert.ok(!JSON.stringify(pieces).includes('addMedia'))
  const pick = pieces[2]
  assert.match(
    pick?.kind === 'run' ? (pick.hint ?? '') : '',
    /Files picker did not show "17-1\.png"/,
  )
  // A name with regex characters matches only itself.
  const dotted = compileStep(files({ id: 'proof-add' }, 'a.png'), {
    ...ios,
    media: () => '/run/media/proof (1).png',
  })
  assert.deepEqual(dotted[2]?.kind === 'run' && dotted[2].commands.at(-1), {
    tapOn: { id: 'proof \\(1\\), png' },
  })
})

// Recent can open without a file the library has (the first photo of a session, API 36): the pick
// waits 5 s, pulls the list down once if the file is not there, and then waits the usual time.
const pickFromRecent = (title: { id: string; text: string }) => [
  { extendedWaitUntil: { visible: title, timeout: 5000, optional: true } },
  {
    runFlow: {
      when: { notVisible: title },
      commands: [{ swipe: { start: '50%, 30%', end: '50%, 75%', duration: 400 } }],
    },
  },
  { extendedWaitUntil: { visible: title, timeout: 15000 } },
  { tapOn: title },
]

test('upload through the Files picker on Android: addMedia, the library has it, open, Recent by name', () => {
  const ctx = { ...android, configDir: '/project', media: () => '/run/media/17-1.png' }
  const pieces = compileStep(
    files({ id: 'proof-add', text: 'Upload from gallery or file' }, 'fixtures/proof.png'),
    ctx,
  )
  const title = { id: 'android:id/title', text: '17-1\\.png' }
  assert.deepEqual(shape(pieces), [
    ['action 1, upload #proof-add, add the file', [{ addMedia: ['/run/media/17-1.png'] }]],
    ['action 1, upload #proof-add, wait for the file in the photo library', '/run/media/17-1.png'],
    ['action 1, upload #proof-add, open the picker', [{ tapOn: { id: 'proof-add' } }]],
    ['action 1, upload #proof-add, pick the file', pickFromRecent(title)],
  ])
  // The tap on `into` keeps its text fallback; the pick fails with what it looked for.
  assert.deepEqual(pieces[2]?.kind === 'run' && pieces[2].fallback, [
    { tapOn: 'Upload from gallery or file' },
  ])
  assert.match(pieces[3]?.kind === 'run' ? (pieces[3].hint ?? '') : '', /DocumentsUI.*Recent/)
})

// Silent if wrong: a document handed to addMedia fails on the device only (it takes images and
// videos), and a photo pushed instead would leave the path every photo upload measured.
test('upload of a document through the Files picker on Android: pushed to Download, scanned, Recent by name', () => {
  const ctx = { ...android, configDir: '/project', media: () => '/run/media/17-1.pdf' }
  const pieces = compileStep(files({ id: 'proof-add' }, 'fixtures/document.pdf'), ctx)
  const title = { id: 'android:id/title', text: '17-1\\.pdf' }
  assert.deepEqual(shape(pieces), [
    [
      'action 1, upload #proof-add, put the file in Download',
      '/run/media/17-1.pdf',
      '/sdcard/Download/17-1.pdf',
    ],
    ['action 1, upload #proof-add, open the picker', [{ tapOn: { id: 'proof-add' } }]],
    ['action 1, upload #proof-add, pick the file', pickFromRecent(title)],
  ])
  assert.ok(!JSON.stringify(pieces).includes('addMedia'))
  // An image keeps addMedia whatever the case of its extension; anything else is pushed.
  for (const [copy, pushed] of [
    ['/run/media/17-2.JPG', false],
    ['/run/media/17-3.docx', true],
    ['/run/media/17-4.mp4', true],
  ] as const) {
    const p = compileStep(files({ id: 'proof-add' }, 'x'), { ...ctx, media: () => copy })
    const place = p.find((q) => q.kind === 'place')
    assert.equal(place?.kind === 'place' && place.push !== undefined, pushed, copy)
    assert.equal(JSON.stringify(p).includes('addMedia'), !pushed, copy)
  }
})

test('the replay of a Files picker upload: on iOS it says how to put the file in On My iPhone', () => {
  const up = files({ id: 'proof-add' }, "fixtures/it's.png")
  const iosYaml = replayFlow(
    'dev.example',
    [[up]],
    { ...ios, configDir: '/project' },
    undefined,
    undefined,
    'SIM-1',
  )
  const notes = iosYaml.slice(0, iosYaml.indexOf('appId: '))
  const body = iosYaml.slice(notes.length)
  assert.match(notes, /^# The Files picker picks each file below by its name/)
  assert.match(notes, /xcrun simctl get_app_container SIM-1 com\.apple\.DocumentsApp groups/)
  assert.match(notes, /"group\.com\.apple\.FileProvider\.LocalStorage"/)
  assert.ok(notes.includes(`#   cp '/project/fixtures/it'\\''s.png' "$dir/"\n`))
  // Not the photo picker's note: nothing goes to the photo library.
  assert.doesNotMatch(notes, /photo picker/)
  const cmds = parse(body.split('---\n')[1] ?? '').slice(1)
  assert.deepEqual(cmds[0], { tapOn: { id: 'proof-add' } })
  assert.deepEqual(cmds.at(-1), { tapOn: { id: "it's, png" } })
  // On Android addMedia is in the file, and the pick waits for the name.
  // Plain YAML: a selector used twice is written twice, not as an anchor and an alias.
  assert.doesNotMatch(iosYaml, /[&*]a\d/)
  const androidYaml = replayFlow('dev.example', [[up]], { ...android, configDir: '/project' })
  assert.match(androidYaml, /^appId: dev.example/)
  assert.doesNotMatch(androidYaml, /[&*]a\d/)
  assert.deepEqual(parse(androidYaml.split('---\n')[1] ?? '').slice(1, 3), [
    { addMedia: ["/project/fixtures/it's.png"] },
    { tapOn: { id: 'proof-add' } },
  ])
})

test('a pause waits, optionally, for an id no screen has', () => {
  const cmds = commands(compileStep(step({ do: [{ wait: { ms: 31000 } }] }), ios))
  assert.deepEqual(cmds, [
    { extendedWaitUntil: { visible: { id: PAUSE_ID }, timeout: 31000, optional: true } },
  ])
})

// Silent if wrong: a tap left out keeps Maestro's longer wait, and a replay without them reruns
// a run that was not the same.
test('settle: quick writes the shorter settle on every tap, nested ones and retries too, and in the replay', () => {
  const quick = { ...ios, quick: true }
  const s = step({
    open: '/home',
    do: [
      { tap: 'Next' },
      { tap: { id: 'save', text: 'Save' } },
      { type: { into: { id: 'name' }, text: 'Ana' } },
    ],
  })
  const pieces = compileStep(s, quick)
  const taps = JSON.stringify(pieces).match(/"tapOn":\{[^}]*\}/g) ?? []
  // The «Open in» answer, alone and inside `runFlow`, Next, save and its text retry, the field.
  assert.deepEqual(taps, [
    '"tapOn":{"text":"Open|Abrir","waitToSettleTimeoutMs":500}',
    '"tapOn":{"text":"Open|Abrir","waitToSettleTimeoutMs":500}',
    '"tapOn":{"text":"Next","waitToSettleTimeoutMs":500}',
    '"tapOn":{"id":"save","waitToSettleTimeoutMs":500}',
    '"tapOn":{"text":"Save","waitToSettleTimeoutMs":500}',
    '"tapOn":{"id":"name","waitToSettleTimeoutMs":500}',
  ])
  assert.ok(!JSON.stringify(compileStep(s, ios)).includes('waitToSettleTimeoutMs'))
  const replay = parse(replayFlow('dev.example', [[s]], quick).split('---\n')[1] ?? '') as object[]
  assert.equal(JSON.stringify(replay).match(/waitToSettleTimeoutMs/g)?.length, 4)
})

test('longPress holds the element; with { id, text } its fallback holds the text', () => {
  const pieces = compileStep(step({ do: [{ longPress: { id: 'row-1', text: 'Row 1' } }] }), ios)
  assert.deepEqual(pieces, [
    {
      kind: 'run',
      what: 'action 1, longPress #row-1',
      commands: [{ longPressOn: { id: 'row-1' } }],
      fallback: [{ longPressOn: 'Row 1' }],
      of: { id: 'row-1', text: 'Row 1' },
      touches: { id: 'row-1', text: 'Row 1' },
    },
  ])
  assert.deepEqual(commands(compileStep(step({ do: [{ longPress: 'Hold me (1)' }] }), android)), [
    { longPressOn: 'Hold me \\(1\\)' },
  ])
})

// Silent if wrong: a hold shorter than the flow asks for ends a recording before its minimum.
test('longPress with hold is a hold piece; the replay file holds with longPressOn and says so', () => {
  const s = step({ do: [{ longPress: { on: { id: 'record' }, hold: 1500 } }] })
  assert.deepEqual(compileStep(s, android), [
    {
      kind: 'hold',
      what: 'action 1, longPress #record for 1500 ms',
      of: { id: 'record' },
      ms: 1500,
      timeout: 15000,
      commands: [{ longPressOn: { id: 'record' } }],
    },
  ])
  const yaml = replayFlow('dev.example', [[s]], android)
  assert.match(
    yaml,
    /# x, step 1: here the run held #record for 1500 ms .*longPressOn, 3 s\.\n- longPressOn:\n {4}id: record\n/,
  )
})

test('a swipe on an element starts from it; a bare swipe stays a screen swipe', () => {
  assert.deepEqual(
    commands(
      compileStep(step({ do: [{ swipe: { on: { id: 'message-4' }, direction: 'right' } }] }), ios),
    ),
    [{ swipe: { from: { id: 'message-4' }, direction: 'RIGHT' } }],
  )
  const pieces = compileStep(
    step({ do: [{ swipe: { on: { id: 'm', text: 'Hi' }, direction: 'left' } }] }),
    android,
  )
  assert.equal(pieces[0]?.what, 'action 1, swipe left on #m')
  assert.deepEqual(pieces[0]?.kind === 'run' && pieces[0].fallback, [
    { swipe: { from: 'Hi', direction: 'LEFT' } },
  ])
  assert.deepEqual(commands(compileStep(step({ do: [{ swipe: 'up' }] }), ios)), [
    { swipe: { direction: 'UP' } },
  ])
})

test('the replay file says, above a flow run in large text, the command that set its text size', () => {
  const tap = step({ do: [{ tap: 'Next' }] })
  const yaml = replayFlow(
    'dev.example',
    [[tap], [tap]],
    ios,
    undefined,
    undefined,
    'SIM-1',
    [],
    ['xcrun simctl ui SIM-1 content_size accessibility-large', undefined],
  )
  const [first, second] = yaml.split('- launchApp').slice(1)
  assert.match(
    yaml,
    /# the flow below ran with the system text size set \(fontScale\): before running it by hand, run `xcrun simctl ui SIM-1 content_size accessibility-large`, and put the device's own size back after\.\n- launchApp/,
  )
  assert.ok(first && second && !second.includes('fontScale'))
})

// Silent if wrong: a pattern that is any element passes every `visible`.
test('contains is its piece with anything around it, line breaks too, and never a blank one', () => {
  const pattern = (contains: string) => {
    const [first] = commands(compileStep(step({ expect: [{ visible: { contains } }] }), ios)) as [
      { extendedWaitUntil: { visible: string } },
    ]
    // As Maestro matches: the whole value, any case, `.` taking a line break.
    return new RegExp(`^(?:${first.extendedWaitUntil.visible})$`, 'is')
  }
  const bubble = 'You.\n8:34 a. m.. Can you help (today)?\nIt is $5. Sent'
  assert.match(bubble, pattern('can you help (today)? It is $5'))
  assert.doesNotMatch(bubble, pattern('help .today'))
  assert.throws(() => pattern(' '), /nothing to look for/)
})
