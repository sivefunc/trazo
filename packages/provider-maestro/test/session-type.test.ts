// `type` on a phone: how many characters the session erases before typing, from what the field
// shows; and how a step's commands go in as few `run` calls as give the same result (speed spec
// 3.6). A fake Maestro: no phone needed.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResolvedStep, TargetConfig } from '@trazo/format'
import { parse } from 'yaml'
import { PhoneSession } from '../src/index.ts'
import type { Maestro } from '../src/mcp.ts'
import { DevicePrep } from '../src/prep.ts'

/**
 * `fails`: a `run` call whose YAML matches it fails, as Maestro does when it finds nothing.
 * `now`: the session's clock (ms).
 */
function session(
  inspect: () => Promise<string>,
  fails?: RegExp,
  now?: () => number,
  sleep?: (ms: number) => Promise<void>,
  platform: 'android' | 'ios' = 'android',
) {
  const sent: string[] = []
  const execs: string[] = []
  let reads = 0
  const maestro = {
    async run(yaml: string) {
      sent.push(yaml)
      if (fails?.test(yaml)) throw new Error('Element not found: Id matching regex: save')
    },
    inspect: () => {
      reads++
      return inspect()
    },
    async close() {},
  } as unknown as Maestro
  const prep = new DevicePrep({ prepare: async () => {}, log: () => {}, now: () => 0 })
  const target: TargetConfig = { name: 'mobile', kind: 'app', [platform]: 'dev.example' }
  const s = new PhoneSession(maestro, {
    platform,
    device: platform === 'ios' ? 'SIM-1' : 'emulator-5554',
    appId: 'dev.example',
    target,
    profile: 'android-x',
    log: () => {},
    saved: {},
    configDir: '/tmp',
    runDir: '/tmp',
    keychain: false,
    prep,
    exec: async (cmd: string, args: string[]) => {
      execs.push(`${cmd} ${args.join(' ')}`)
      return ''
    },
    ...(now ? { now } : {}),
    ...(sleep ? { sleep } : {}),
  })
  return { s, sent, execs, reads: () => reads }
}

const at = { file: 'register.flow.yaml', line: 1, col: 1 }
const step = (id: string): ResolvedStep => ({
  on: 'mobile',
  do: [{ type: { into: { id }, text: 'Ana' } }],
  flow: 'register',
  index: 1,
  at,
})

const screen = (elements: unknown[]) =>
  JSON.stringify({ ui_schema: { platform: 'android' }, elements })

/** The commands of one `run` call. */
const commandsOf = (yaml: string) => parse(yaml.split('---\n')[1] ?? '') as unknown[]

/** The `charactersToErase` of each erase sent, in order. */
const erased = (sent: string[]) =>
  sent.flatMap((y) => [...y.matchAll(/charactersToErase: (\d+)/g)].map((m) => Number(m[1])))

// Silent if wrong: erasing too little leaves old text before the new one, and the field reads
// wrong only on screens that start filled; erasing a fixed 500 made an Android run 2.5 times longer.
test('type erases what the field shows, nothing when it is empty, 500 when it cannot tell', async () => {
  const name = 'name'
  const filled = session(async () =>
    screen([{ rid: name, cls: 'android.widget.EditText', txt: 'Old text' }]),
  )
  assert.equal((await filled.s.step(step(name), {})).ok, true)
  assert.deepEqual(erased(filled.sent), [8])
  // The field is read before its tap: tap, erase and text go in one call.
  assert.equal(filled.sent.length, 1)
  assert.deepEqual(commandsOf(filled.sent[0] ?? ''), [
    { tapOn: { id: 'name' } },
    { eraseText: { charactersToErase: 8 } },
    { inputText: 'Ana' },
  ])

  const empty = session(async () => screen([{ rid: name, cls: 'android.widget.EditText' }]))
  assert.equal((await empty.s.step(step(name), {})).ok, true)
  assert.deepEqual(erased(empty.sent), [])

  // The field is not on the screen read: Maestro may still find it, so the fixed count.
  const missing = session(async () => screen([{ rid: 'other', txt: 'Something' }]))
  assert.equal((await missing.s.step(step(name), {})).ok, true)
  assert.deepEqual(erased(missing.sent), [500])

  // The screen cannot be read at all.
  const unreadable = session(async () => {
    throw new Error('inspect_screen timed out')
  })
  assert.equal((await unreadable.s.step(step(name), {})).ok, true)
  assert.deepEqual(erased(unreadable.sent), [500])
})

const field = (rid: string, txt?: string) => ({
  rid,
  cls: 'android.widget.EditText',
  ...(txt ? { txt } : {}),
})
const steps = (...actions: NonNullable<ResolvedStep['do']>): ResolvedStep => ({
  on: 'mobile',
  do: actions,
  flow: 'register',
  index: 1,
  at,
})
const save = { tap: { id: 'save', text: 'Save' } }

// Silent if wrong: a tap by the text lands on whatever shows it (a title, a label) while the
// element with the id is still being drawn, and the replay file reruns something else than the run.
test('an `{ id, text }` tap joins the call only when the screen shows the id; otherwise it runs alone, the id first', async () => {
  const next = { tap: 'Next' }
  // The id is on the screen: one call, by the id.
  const byId = session(async () => screen([{ rid: 'save', txt: 'Save' }]))
  assert.equal((await byId.s.step(steps(save, next), {})).ok, true)
  assert.deepEqual(byId.sent.map(commandsOf), [[{ tapOn: { id: 'save' } }, { tapOn: 'Next' }]])

  // The id is absent and the text shows: the tap runs alone and Maestro waits for the id, which
  // comes (the element was still being drawn). The text is never tapped.
  const idLater = session(async () => screen([{ txt: 'Save' }]))
  const drawn = steps(save, next)
  assert.equal((await idLater.s.step(drawn, {})).ok, true)
  assert.deepEqual(idLater.sent.map(commandsOf), [[{ tapOn: { id: 'save' } }], [{ tapOn: 'Next' }]])
  assert.doesNotMatch(idLater.s.replay([[drawn]])?.content ?? '', /- tapOn: Save\n/)

  // The id is absent and never comes (an Android view with no id): the id first, then the text,
  // and the replay says so.
  const byText = session(async () => screen([{ txt: 'Save' }]), /id: save/)
  const s = steps(save, next)
  assert.equal((await byText.s.step(s, {})).ok, true)
  assert.deepEqual(byText.sent.map(commandsOf), [
    [{ tapOn: { id: 'save' } }],
    [{ tapOn: 'Save' }],
    [{ tapOn: 'Next' }],
  ])
  assert.match(byText.s.replay([[s]])?.content ?? '', /- tapOn: Save\n/)

  // Neither yet: the tap runs alone and is retried with the text when the id is not found.
  const neither = session(async () => screen([{ txt: 'Loading' }]), /id: save/)
  const later = steps(save, next)
  assert.equal((await neither.s.step(later, {})).ok, true)
  assert.deepEqual(neither.sent.map(commandsOf), [
    [{ tapOn: { id: 'save' } }],
    [{ tapOn: 'Save' }],
    [{ tapOn: 'Next' }],
  ])
  assert.match(neither.s.replay([[later]])?.content ?? '', /- tapOn: Save\n/)

  // After a call of the same step the screen is read again: an earlier action may have changed it.
  const after = session(async () => screen([field('name'), { rid: 'save', txt: 'Save' }]))
  await after.s.step(steps({ type: { into: { id: 'name' }, text: 'Ana' } }, save), {})
  assert.equal(after.sent.length, 2)
  assert.equal(after.reads(), 2)
})

// Silent if wrong: a field read before an earlier call of the same step erases what it showed
// then, not now, and leaves old text in front of the new.
test('after a call, the screen is read again; the screen the runner read is used until one', async () => {
  const answers = [
    screen([field('name', 'Old'), field('city')]),
    screen([field('name', 'Ana'), field('city', 'Somewhere long')]),
  ]
  let n = 0
  const two = session(async () => answers[Math.min(n++, answers.length - 1)] ?? '')
  await two.s.tree() // the runner's read after the step before
  const s = steps(save, { type: { into: { id: 'city' }, text: 'Lima' } })
  // `save` is shown by neither form on these screens, so it runs alone and the city is read after.
  assert.equal((await two.s.step(s, {})).ok, true)
  assert.deepEqual(erased(two.sent), [14])
  assert.equal(two.reads(), 2, "the first decision used the runner's read, the second a new one")

  // A step after a call never decides from the screen read before it.
  const again = session(async () => screen([field('name', 'Old')]))
  await again.s.tree()
  await again.s.step(steps({ tap: 'Next' }), {})
  await again.s.step(step('name'), {})
  assert.equal(again.reads(), 2)
})

// Silent if wrong: after minutes of `api` steps the phone step decides from a screen the app has
// since changed by itself, and erases or taps by what it showed then.
test('a screen read more than 1 s before the step is read again', async () => {
  let t = 0
  const old = session(
    async () => screen([field('name', 'Old')]),
    undefined,
    () => t,
  )
  await old.s.tree() // the runner's read, at 0
  t = 1000 // still good
  await old.s.step(step('name'), {})
  assert.equal(old.reads(), 1)
  await old.s.tree() // read again after that step, at 1000
  t = 2001 // older than 1 s: read again
  await old.s.step(step('name'), {})
  assert.equal(old.reads(), 3)
})

const KEYBOARD = {
  rid: 'com.google.android.inputmethod.latin:id/keyboard_holder',
  b: '[0,600][400,900]',
}
const button = (y: number) => ({ rid: 'go', txt: 'Go', b: `[0,${y}][400,${y + 60}]` })
const login = steps({ type: { into: { id: 'name' }, text: 'Ana' } }, { tap: { id: 'go' } })

// Silent if wrong: Maestro taps where the button was before the app moved it above the keyboard,
// presses the key there, and the field reads "Ana0" while the step fails one screen later as "the
// wrong screen" (2026-12-10, an iOS login under load).
test('a tap after typing waits until the keyboard is off its element', async () => {
  let t = 0
  const answers = [
    screen([field('name'), button(700)]), // before the field's tap: no keyboard yet
    screen([field('name', 'Ana'), button(700), KEYBOARD]), // the keyboard is up, the button not moved
    screen([field('name', 'Ana'), button(700), KEYBOARD]),
    screen([field('name', 'Ana'), button(520), KEYBOARD]), // moved above it
  ]
  let n = 0
  const late = session(
    async () => answers[Math.min(n++, answers.length - 1)] ?? '',
    undefined,
    () => t,
    async (ms) => {
      t += ms
    },
  )
  assert.equal((await late.s.step(login, {})).ok, true)
  // The text first, then the tap alone, once a read shows the button clear of the keyboard.
  assert.deepEqual(late.sent.map(commandsOf), [
    [{ tapOn: { id: 'name' } }, { inputText: 'Ana' }],
    [{ tapOn: { id: 'go' } }],
  ])
  assert.equal(late.reads(), 4)

  // It never moves: the step fails naming the element, and the key is never pressed.
  const covered = session(
    async () => screen([field('name', 'Ana'), button(700), KEYBOARD]),
    undefined,
    () => t,
    async (ms) => {
      t += ms
    },
  )
  const r = await covered.s.step(login, {})
  assert.equal(r.ok, false)
  assert.match(r.ok ? '' : (r.error ?? ''), /go.* is still under the keyboard after 5 s/)
  assert.equal(covered.sent.length, 1)

  // Nothing typed: the tap joins the call as before, with no read for the keyboard.
  const plain = session(async () => screen([button(700), KEYBOARD]))
  assert.equal((await plain.s.step(steps({ tap: { id: 'go' } }, { tap: 'Next' }), {})).ok, true)
  assert.equal(plain.sent.length, 1)
  assert.equal(plain.reads(), 0)
})

// Silent if wrong: a `type` that ends a `capture: false` step has no screen read after it, and the
// next step's first tap lands where the button was, on a key.
test('a tap in the step after typing is checked too, until a relaunch', async () => {
  let t = 0
  const clock = {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms
    },
  }
  const covered = async () => screen([field('name', 'Ana'), button(700), KEYBOARD])
  const typeOnly: ResolvedStep = { ...step('name'), capture: false }
  const tap = steps({ tap: { id: 'go' } })

  const next = session(covered, undefined, clock.now, clock.sleep)
  assert.equal((await next.s.step(typeOnly, {})).ok, true)
  const r = await next.s.step(tap, {})
  assert.equal(r.ok, false)
  assert.match(r.ok ? '' : (r.error ?? ''), /go.* is still under the keyboard after 5 s/)
  assert.equal(next.sent.length, 1, 'the tap is never sent')

  // Once checked, the next tap is not; a relaunch clears it too.
  const clear = session(
    async () => screen([field('name', 'Ana'), button(520), KEYBOARD]),
    undefined,
    clock.now,
    clock.sleep,
  )
  assert.equal((await clear.s.step(typeOnly, {})).ok, true)
  const before = clear.reads()
  assert.equal((await clear.s.step(tap, {})).ok, true)
  assert.equal(clear.reads(), before + 1)
  assert.equal((await clear.s.step(tap, {})).ok, true)
  assert.equal(clear.reads(), before + 1)

  const relaunched = session(covered, undefined, clock.now, clock.sleep)
  assert.equal((await relaunched.s.step(typeOnly, {})).ok, true)
  await relaunched.s.relaunch()
  assert.equal((await relaunched.s.step(tap, {})).ok, true)
})

// Silent if it were faked: a recorder that starts on a long press and stops on release would record nothing, with every
// command green. No way of holding on a phone reached the app as a held press and a release (2026-12-12), so both refuse.
test('longPress with hold is refused on both phones, with nothing sent', async () => {
  for (const platform of ['ios', 'android'] as const) {
    const phone = session(
      async () => screen([{ rid: 'record', b: '[100,200][300,400]' }]),
      undefined,
      undefined,
      undefined,
      platform,
    )
    const r = await phone.s.step(steps({ longPress: { on: { id: 'record' }, hold: 1500 } }), {})
    assert.equal(r.ok, false)
    assert.match(
      r.error ?? '',
      /does not work on (iOS|Android): the app never sees the press held and then released/,
    )
    assert.deepEqual(phone.sent, [])
    assert.deepEqual(phone.execs, [])
  }
})

// The error is what a person reads: a field that is right reads wrong, and says only its name.
test('expect text on iOS reads what is written in a field that has a name, and nothing in an empty one', async () => {
  const reads = async (raw: Record<string, string>, equals: string) => {
    const { s } = session(
      async () =>
        JSON.stringify({ ui_schema: { platform: 'ios' }, elements: [{ rid: 'note', ...raw }] }),
      undefined,
      undefined,
      undefined,
      'ios',
    )
    const expect = [{ text: { of: { id: 'note' }, equals }, timeout: 0 }]
    return (await s.step({ on: 'mobile', flow: 'f', index: 1, at, expect }, {})).error ?? 'ok'
  }
  const written = { a11y: 'Note', txt: 'Call at noon', val: 'Call at noon', hint: 'Your note' }
  assert.equal(await reads(written, 'Call at noon'), 'ok')
  assert.match(await reads(written, 'Call'), /reads "Note" with "Call at noon" in it, not "Call"/)
  const empty = { a11y: 'Note', txt: 'Your note', val: 'Your note', hint: 'Your note' }
  assert.equal(await reads(empty, ''), 'ok')
  assert.notEqual(await reads(empty, 'Your note'), 'ok')
})
