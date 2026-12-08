import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Flow, type Platform, ResolveError, resolve, type Step } from '../src/index.ts'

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
