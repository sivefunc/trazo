// The password rule (spec 6.3) without a browser: the in-page functions run against a small fake
// DOM that records every focus, click and key press, and the replay file's helpers run against a
// fake locator. A defect here would be silent: a focused password field only shows as a machine
// whose window manager stops answering.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResolvedStep } from '@trazo/format'
import { blurPassword, isPassword, typeSecret } from '../src/locate.ts'
import { passwordHelpers, replayScript } from '../src/replay.ts'

const touched: string[] = []

class FakeInput {
  type = 'text'
  id = ''
  name = ''
  stored = ''
  focus() {
    touched.push('focus')
  }
  click() {
    touched.push('click')
  }
  blur() {
    touched.push('blur')
  }
  dispatchEvent(e: Event) {
    touched.push(`${e.type}${e.bubbles ? ' bubbles' : ''}`)
    return true
  }
  matches() {
    return true // an input is a control
  }
}
// The native setter the page function must use (React's value tracking sits on the instance).
Object.defineProperty(FakeInput.prototype, 'value', {
  get(this: FakeInput) {
    return this.stored
  },
  set(this: FakeInput, v: string) {
    touched.push('native value setter')
    this.stored = v
  },
})
class FakeLabel {
  control: FakeInput | null = null
}
// Text inside a label, not itself a control: `fill` and a click reach the label's control.
class FakeSpan {
  label: FakeLabel | null = null
  isContentEditable = false
  matches() {
    return false
  }
  closest(selector: string) {
    return selector === 'label' ? this.label : null
  }
}
class FakeHTMLElement {}
const g = globalThis as Record<string, unknown>
g.HTMLInputElement = FakeInput
g.HTMLLabelElement = FakeLabel
g.HTMLElement = FakeHTMLElement
const doc: { activeElement: unknown } = { activeElement: null }
g.document = doc

const input = (type: string, id = '') => Object.assign(new FakeInput(), { type, id })
const asEl = (x: unknown) => x as Element

test('a password field gets its value with no focus, click or key press', () => {
  touched.length = 0
  const pin = input('password', 'login-pin')
  assert.equal(typeSecret(asEl(pin), 's3cret-value'), true)
  assert.equal(pin.stored, 's3cret-value')
  assert.deepEqual(touched, ['native value setter', 'input bubbles', 'change bubbles'])

  // Through its label, the same.
  touched.length = 0
  const label = Object.assign(new FakeLabel(), { control: input('password') })
  assert.equal(isPassword(asEl(label)), true)
  assert.equal(typeSecret(asEl(label), 'x'), true)
  assert.deepEqual(touched, ['native value setter', 'input bubbles', 'change bubbles'])

  // Text inside the label (a span around "Password"), as `fill` and a click resolve it.
  touched.length = 0
  const span = Object.assign(new FakeSpan(), {
    label: Object.assign(new FakeLabel(), { control: input('password') }),
  })
  assert.equal(isPassword(asEl(span)), true)
  assert.equal(typeSecret(asEl(span), 'x'), true)
  assert.deepEqual(touched, ['native value setter', 'input bubbles', 'change bubbles'])
  // A span outside any label is no password field.
  assert.equal(isPassword(asEl(new FakeSpan())), false)

  // Any other field is left alone: the provider fills it.
  touched.length = 0
  const email = input('email')
  assert.equal(isPassword(asEl(email)), false)
  assert.equal(typeSecret(asEl(email), 'x'), false)
  assert.equal(email.stored, '')
  assert.deepEqual(touched, [])
})

test('a password field the page focused loses the focus and is named', () => {
  touched.length = 0
  doc.activeElement = input('password', 'login-pin')
  assert.equal(blurPassword(), 'login-pin')
  assert.deepEqual(touched, ['blur'])
  doc.activeElement = input('text', 'name')
  assert.equal(blurPassword(), '')
  doc.activeElement = null
})

/** A locator over one fake element, recording what the replay does to it. */
function fakeLocator(el: unknown, calls: string[]) {
  return {
    async evaluate(fn: (el: unknown, arg?: unknown) => unknown, arg?: unknown) {
      return fn(el, arg)
    },
    async fill(text: string) {
      calls.push(`fill ${text}`)
    },
    async click() {
      calls.push('click')
    },
    async focus() {
      calls.push('focus')
    },
    async press(key: string) {
      calls.push(`press ${key}`)
    },
  }
}

test("the replay file's helpers never fill, tap, focus or press a password field", async () => {
  const page = { evaluate: async (fn: () => unknown) => fn() }
  const { typeInto, tapOn, guard } = new Function(
    'page',
    `${passwordHelpers}\nreturn { typeInto, tapOn, guard }`,
  )(page) as {
    typeInto: (l: unknown, t: string) => Promise<void>
    tapOn: (l: unknown) => Promise<void>
    guard: (what: string) => Promise<void>
  }
  const calls: string[] = []
  touched.length = 0
  const pin = input('password', 'login-pin')
  await typeInto(fakeLocator(pin, calls), 's3cret-value')
  assert.equal(pin.stored, 's3cret-value')
  await assert.rejects(tapOn(fakeLocator(pin, calls)), /never taps a password field/)
  assert.deepEqual(calls, [])
  assert.ok(!touched.includes('focus') && !touched.includes('click'))

  // Other fields are filled and tapped as before.
  await typeInto(fakeLocator(input('email'), calls), 'a@example.test')
  await tapOn(fakeLocator(input('button'), calls))
  assert.deepEqual(calls, ['fill a@example.test', 'click'])

  doc.activeElement = input('password', 'login-pin')
  await assert.rejects(guard('Action 2'), /Action 2: the page gave the focus to login-pin/)
  doc.activeElement = null
})

test('the replay file types and taps only through the helpers, and writes localStorage first', () => {
  const at = { file: 'f.flow.yaml', line: 1, col: 1 }
  const steps: ResolvedStep[] = [
    {
      on: 'site',
      flow: 'f',
      index: 1,
      at,
      localStorage: { 'app.token': 'abc' },
      open: '/login',
      do: [
        { type: { into: { id: 'login-email' }, text: 'a@example.test' } },
        { type: { into: { id: 'login-pin' }, text: '<secret APP_PIN>' } },
        { click: { id: 'login-submit' } },
        { tap: 'Sign in' },
        { upload: { into: 'Add photo', file: 'photo.jpg' } },
      ],
    },
  ]
  const script = replayScript([steps], {
    target: 'site',
    base: 'http://127.0.0.1:4010',
    viewport: { width: 1440, height: 900 },
    mobile: false,
    configDir: '/tmp',
  })
  assert.ok(script.includes(passwordHelpers))
  const body = script.slice(script.indexOf('\ntry {')) // the steps, after the helpers
  for (const call of ['.fill(', '.click(', '.focus(', '.press(', '.type('])
    assert.ok(!body.includes(call), `a step calls ${call} directly`)
  assert.match(body, /await typeInto\(byId\("login-pin"\), \(process\.env\["APP_PIN"\] \?\? ''\)\)/)
  assert.match(body, /await tapOn\(byId\("login-submit"\)\)/)
  assert.match(body, /tapOn\(byText\("Add photo", 1000\)\)\]\)/)
  assert.match(body, /await guard\("Action 5"\)/)
  const lines = body.split('\n').map((l) => l.trim())
  const write = lines.indexOf(
    'const once = await page.addInitScript(writeStorage, {"app.token":"abc"})',
  )
  assert.ok(
    write > 0 &&
      lines[write + 1] ===
        'try { await page.goto("http://127.0.0.1:4010/login") } finally { await once.dispose() }',
  )
})
