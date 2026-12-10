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
function session(inspect: () => Promise<string>, fails?: RegExp, now?: () => number) {
  const sent: string[] = []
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
  const target: TargetConfig = { name: 'mobile', kind: 'app', android: 'dev.example' }
  const s = new PhoneSession(maestro, {
    platform: 'android',
    device: 'emulator-5554',
    appId: 'dev.example',
    target,
    profile: 'android-x',
    log: () => {},
    saved: {},
    configDir: '/tmp',
    runDir: '/tmp',
    keychain: false,
    prep,
    ...(now ? { now } : {}),
  })
  return { s, sent, reads: () => reads }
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
