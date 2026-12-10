import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  type Flow,
  type Platform,
  ResolveError,
  resolve,
  Shortcuts,
  type Step,
} from '../src/index.ts'

let line = 0
function step(fields: Partial<Step>): Step {
  line++
  return { on: 'mobile', ...fields, at: { file: 'test', line, col: 1 } }
}
function flow(name: string, steps: Step[], from?: string): Flow {
  const f: Flow = { name, title: name, category: '', steps, file: `${name}.flow.yaml`, hash: '' }
  if (from) {
    const [fl, screen] = from.split('@') as [string, string]
    f.from = { flow: fl, screen }
  }
  return f
}
function flows(...list: Flow[]): Map<string, Flow> {
  return new Map(list.map((f) => [f.name, f]))
}
const screens = (name: string, all: Map<string, Flow>, p: Platform = 'ios') =>
  resolve(name, all, p).map((s) => `${s.index}:${s.flow}:${s.screen ?? '-'}`)

const register = flow('register', [
  step({ screen: 'welcome' }),
  step({ screen: 'home' }),
  step({ screen: 'profile' }),
  step({ screen: 'home' }),
])

test('from: cuts the other flow at the first step that ends on the screen', () => {
  const all = flows(register, flow('send', [step({ screen: 'sent' })], 'register@home'))
  assert.deepEqual(screens('send', all), ['1:register:welcome', '2:register:home', '3:send:sent'])
})

test('use: inside a flow that starts with from:', () => {
  const login = flow('login', [step({ screen: 'login' }), step({ screen: 'home' })])
  const all = flows(
    register,
    login,
    flow(
      'again',
      [step({ screen: 'welcome' }), step({ use: 'login' }), step({ screen: 'done' })],
      'register@home',
    ),
  )
  assert.deepEqual(screens('again', all), [
    '1:register:welcome',
    '2:register:home',
    '3:again:welcome',
    '4:login:login',
    '5:login:home',
    '6:again:done',
  ])
})

test('a cycle through from: and use: is an error that names the chain', () => {
  const all = flows(
    flow('a', [step({ use: 'b' })]),
    flow('b', [step({ screen: 'home' })], 'a@home'),
  )
  assert.throws(
    () => resolve('a', all, 'ios'),
    (e: unknown) =>
      e instanceof ResolveError && e.kind === 'cycle' && e.message.includes('a → b → a'),
  )
})

test('only: steps vanish on other platforms, also through use:', () => {
  const photos = flow('photos', [step({ screen: 'photos' }), step({ only: ['ios', 'android'] })])
  const all = flows(
    photos,
    flow('new', [
      step({ screen: 'start' }),
      step({ only: ['web'] }),
      step({ use: 'photos', only: ['web', 'ios'] }),
    ]),
  )
  assert.deepEqual(screens('new', all, 'ios'), ['1:new:start', '2:photos:photos', '3:photos:-'])
  assert.deepEqual(screens('new', all, 'web'), ['1:new:start', '2:new:-', '3:photos:photos'])
  assert.deepEqual(screens('new', all, 'android'), ['1:new:start'])
  assert.deepEqual(resolve('new', all, 'ios')[2]?.only, ['ios'])
})

test('from: cuts the other flow after its only: filter, per platform', () => {
  const split = flow('split', [
    step({ screen: 'form' }),
    step({ screen: 'done', only: ['web'] }),
    step({ screen: 'done-native', only: ['ios', 'android'] }),
  ])
  const all = flows(split, flow('next', [step({ screen: 'next' })], 'split@done'))
  assert.deepEqual(screens('next', all, 'web'), ['1:split:form', '2:split:done', '3:next:next'])
  // On a phone the web-only step does not end on `done`: the flow never gets there.
  assert.throws(
    () => resolve('next', all, 'ios'),
    (e: unknown) =>
      e instanceof ResolveError &&
      e.kind === 'missing-screen' &&
      e.message === 'The flow `split` never reaches the screen `done` on ios.',
  )
})

// Shortcuts (speed spec 3.2). Silent if wrong: a run would sign in through the wrong steps, or
// never through the real ones, and still pass.
const signIn = flow('sign-in', [
  step({ screen: 'welcome' }),
  step({ screen: 'pin' }),
  step({ screen: 'home', save: { token: { textOf: 'Token' } } }),
])
const quick = (() => {
  const f = flow('sign-in-quick', [step({ on: 'api' }), step({ screen: 'home' })])
  f.shortcut = 'sign-in'
  return f
})()
const pay = flow('pay', [
  step({ screen: 'cart' }),
  step({ use: 'sign-in' }),
  step({ screen: 'paid' }),
])
const send = flow('send', [step({ use: 'sign-in' }), step({ screen: 'sent' })])
const shortcutFlows = () => flows(signIn, quick, pay, send)
/** Each flow resolved in run order with one Shortcuts, as the runner does: who ran, and the notes. */
function runOrder(mode: 'once' | 'always' | 'never', names: string[], all = shortcutFlows()) {
  const sc = new Shortcuts(all, 'ios', mode)
  return {
    flows: names.map((n) => [...new Set(resolve(n, all, 'ios', sc).map((s) => s.flow))].join(' ')),
    notes: sc.take(),
  }
}

test('shortcuts once: the first use runs the flow in full, the later ones its shortcut', () => {
  const r = runOrder('once', ['pay', 'send', 'pay'])
  assert.deepEqual(r.flows, ['pay sign-in', 'sign-in-quick send', 'pay sign-in-quick'])
  assert.deepEqual(r.notes, [
    'use: sign-in in full (the first in this run; later ones take sign-in-quick)',
    'use: sign-in through the shortcut sign-in-quick (2 steps instead of 3)',
    'use: sign-in through the shortcut sign-in-quick (2 steps instead of 3)',
  ])
})

test('shortcuts always: every use runs the shortcut; never: none does', () => {
  assert.deepEqual(runOrder('always', ['pay', 'send']).flows, [
    'pay sign-in-quick',
    'sign-in-quick send',
  ])
  const never = runOrder('never', ['pay', 'send'])
  assert.deepEqual(never.flows, ['pay sign-in', 'sign-in send'])
  assert.deepEqual(never.notes, [])
  // The shortcut's steps are recorded under its own name, numbered in the run's order.
  const all = shortcutFlows()
  assert.deepEqual(
    resolve('pay', all, 'ios', new Shortcuts(all, 'ios', 'always')).map(
      (s) => `${s.index}:${s.flow}:${s.screen ?? '-'}`,
    ),
    ['1:pay:cart', '2:sign-in-quick:-', '3:sign-in-quick:home', '4:pay:paid'],
  )
})

test('from: a parent whose use: is whole takes the shortcut; a cut inside the use runs its steps', () => {
  const all = shortcutFlows()
  all.set('after-pay', flow('after-pay', [step({ screen: 'receipt' })], 'pay@paid'))
  all.set('at-pin', flow('at-pin', [step({ screen: 'help' })], 'pay@pin'))
  const sc = new Shortcuts(all, 'ios', 'always')
  const ran = (name: string) =>
    resolve(name, all, 'ios', sc).map((s) => `${s.flow}:${s.screen ?? '-'}`)
  assert.deepEqual(ran('after-pay'), [
    'pay:cart',
    'sign-in-quick:-',
    'sign-in-quick:home',
    'pay:paid',
    'after-pay:receipt',
  ])
  assert.deepEqual(ran('at-pin'), ['pay:cart', 'sign-in:welcome', 'sign-in:pin', 'at-pin:help'])
  // The cut is not a use of sign-in: under `once` it does not count as the first.
  const once = new Shortcuts(all, 'ios', 'once')
  resolve('at-pin', all, 'ios', once)
  assert.deepEqual(once.take(), [])
})

// Silent if wrong: the flows that start from a parent's signed-in screen always sign in in full,
// with no line in the log, and never count as the first under `once`.
test('from: a cut on the last screen of the used flow is a whole use: shortcut, notes and `once`', () => {
  const all = shortcutFlows()
  all.set('at-home', flow('at-home', [step({ screen: 'menu' })], 'pay@home'))
  const always = new Shortcuts(all, 'ios', 'always')
  assert.deepEqual(
    resolve('at-home', all, 'ios', always).map((s) => `${s.flow}:${s.screen ?? '-'}`),
    ['pay:cart', 'sign-in-quick:-', 'sign-in-quick:home', 'at-home:menu'],
  )
  assert.deepEqual(always.take(), [
    'use: sign-in through the shortcut sign-in-quick (2 steps instead of 3)',
  ])
  // Under `once` it is the first use: in full, and the next one takes the shortcut.
  const r = runOrder('once', ['at-home', 'send'], all)
  assert.deepEqual(r.flows, ['pay sign-in at-home', 'sign-in-quick send'])
  assert.deepEqual(r.notes, [
    'use: sign-in in full (the first in this run; later ones take sign-in-quick)',
    'use: sign-in through the shortcut sign-in-quick (2 steps instead of 3)',
  ])
  // Without shortcuts the cut runs the flow's own steps, as before.
  assert.deepEqual(screens('at-home', all), [
    '1:pay:cart',
    '2:sign-in:welcome',
    '3:sign-in:pin',
    '4:sign-in:home',
    '5:at-home:menu',
  ])
})

// Silent if wrong: the flow that exists to test the sign-in passes through the shortcut and
// never touches the sign-in screens.
test('a use: with shortcuts: never runs in full in every profile, and counts as the full run under once', () => {
  const all = shortcutFlows()
  all.set('sign-in-test', flow('sign-in-test', [step({ use: 'sign-in', shortcuts: 'never' })]))
  const always = runOrder('always', ['sign-in-test', 'pay'], all)
  assert.deepEqual(always.flows, ['sign-in', 'pay sign-in-quick'])
  assert.deepEqual(always.notes, [
    'use: sign-in in full (its step says shortcuts: never)',
    'use: sign-in through the shortcut sign-in-quick (2 steps instead of 3)',
  ])
  const once = runOrder('once', ['sign-in-test', 'pay', 'sign-in-test'], all)
  assert.deepEqual(once.flows, ['sign-in', 'pay sign-in-quick', 'sign-in'])
  assert.deepEqual(runOrder('never', ['sign-in-test'], all).notes, [])
})

// Silent if wrong: every flow that starts after the sign-in test would sign in in full, in every profile.
test('shortcuts: never holds only in the flow that is run, not in one that pulls it in', () => {
  const all = shortcutFlows()
  all.set('sign-in-test', flow('sign-in-test', [step({ use: 'sign-in', shortcuts: 'never' })]))
  all.set('after-test', flow('after-test', [step({ screen: 'menu' })], 'sign-in-test@home'))
  all.set(
    'wraps-test',
    flow('wraps-test', [step({ use: 'sign-in-test' }), step({ screen: 'menu' })]),
  )
  const always = runOrder('always', ['after-test', 'wraps-test', 'sign-in-test'], all)
  assert.deepEqual(always.flows, [
    'sign-in-quick after-test',
    'sign-in-quick wraps-test',
    'sign-in',
  ])
  assert.deepEqual(always.notes, [
    'use: sign-in through the shortcut sign-in-quick (2 steps instead of 3)',
    'use: sign-in through the shortcut sign-in-quick (2 steps instead of 3)',
    'use: sign-in in full (its step says shortcuts: never)',
  ])
})

test('a shortcut with no steps on the platform is not taken, and the notes say so once', () => {
  const all = shortcutFlows()
  all.set('sign-in-quick', {
    ...quick,
    steps: quick.steps.map((s) => ({ ...s, only: ['web'] as Platform[] })),
  })
  const r = runOrder('always', ['pay', 'send'], all)
  assert.deepEqual(r.flows, ['pay sign-in', 'sign-in send'])
  assert.deepEqual(r.notes, [
    'use: sign-in in full: its shortcut sign-in-quick has no steps on ios',
  ])
})
