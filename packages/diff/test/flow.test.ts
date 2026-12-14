import assert from 'node:assert/strict'
import { test } from 'node:test'
import sharp from 'sharp'
import { diffFlow, type FlowItem, matchFlow, type ScreenCapture } from '../src/index.ts'

// Every screen shares one small image; what tells screens apart here is their texts.
const objects = new Map<string, Uint8Array>()
const image = sharp({ create: { width: 20, height: 40, channels: 4, background: '#ffffff' } })
  .png()
  .toBuffer()
  .then((b) => objects.set('img', new Uint8Array(b)))
const load = async (hash: string) => {
  await image
  const bytes = objects.get(hash)
  if (!bytes) throw new Error(`no object ${hash}`)
  return bytes
}

const cap = (screen: string, texts: string[], replaces: string[] = []): ScreenCapture => {
  const tree = {
    role: 'group',
    bounds: [0, 0, 20, 40],
    children: texts.map((text) => ({ role: 'text', text, children: [] })),
  }
  objects.set(`tree:${screen}`, new TextEncoder().encode(JSON.stringify(tree)))
  return {
    target: 'mobile',
    screen,
    image: 'img',
    tree: `tree:${screen}`,
    masks: [],
    replaces,
    platform: 'ios',
  }
}

/** "kind a→b" per item, screens by name. */
const show = (items: FlowItem[]) =>
  items.map((it) => {
    const names = (x: ScreenCapture | ScreenCapture[]) =>
      (Array.isArray(x) ? x : [x]).map((c) => c.screen).join('+')
    if (it.kind === 'added') return `added ${names(it.b)}`
    if (it.kind === 'removed') return `removed ${names(it.a)}`
    return `${it.kind} ${names(it.a)}→${names(it.b)}`
  })

test('insertions and deletions in the middle', async () => {
  const login = cap('login', ['Log in', 'Phone'])
  const home = cap('home', ['Home', 'My requests'])
  const tutorial = cap('tutorial', ['How it works', 'Swipe to learn more'])
  const profile = cap('profile', ['Profile', 'Log out'])
  const settings = cap('settings', ['Settings', 'Dark mode'])
  const bye = cap('bye', ['Goodbye'])
  const items = await diffFlow(
    [login, home, tutorial, profile, bye],
    [login, home, profile, settings, bye],
    load,
  )
  assert.deepEqual(show(items), [
    'same login→login',
    'same home→home',
    'removed tutorial',
    'same profile→profile',
    'added settings',
    'same bye→bye',
  ])
})

// The viewer matches every pair of runs on each build: a screenshot read here costs it a pixel diff.
test('matching a flow reads no screenshot', async () => {
  const home = cap('home', ['Home', 'My requests'])
  const old = cap('your-details', ['Your details', 'First name', 'Last name'])
  const now = cap('about-you', ['About you', 'First name', 'Last name'])
  const items = await matchFlow([home, old], [home, now], async (hash) => {
    assert.notEqual(hash, 'img')
    return load(hash)
  })
  assert.deepEqual(
    items.map((it) => it.kind),
    ['paired', 'renamed'],
  )
})

test('a rename keeps most of the texts', async () => {
  const home = cap('home', ['Home', 'Back'])
  const done = cap('done', ['Done', 'Back'])
  const yours = cap('your-details', [
    'Your details',
    'First name',
    'Last name',
    'ID number',
    'Continue',
    'Back',
  ])
  const about = cap('about-you', [
    'About you',
    'First name',
    'Last name',
    'ID number',
    'Continue',
    'Back',
  ])
  const items = await diffFlow([home, yours, done], [home, about, done], load)
  assert.deepEqual(show(items), [
    'same home→home',
    'renamed your-details→about-you',
    'same done→done',
  ])
  const renamed = items[1]
  assert.ok(renamed?.kind === 'renamed')
  assert.equal(renamed.similarity, 0.8)
})

test('3 → 1 is a possible merge; texts on every screen do not make one', async () => {
  const chrome = ['Back', 'Continue']
  const welcome = cap('welcome', ['Welcome', ...chrome])
  const home = cap('home', ['Home', ...chrome])
  const intro1 = cap('intro-1', ['Step one of three', 'Report a problem', ...chrome])
  const intro2 = cap('intro-2', ['Step two of three', 'Follow your request', ...chrome])
  const intro3 = cap('intro-3', ['Step three of three', 'Book an appointment', ...chrome])
  const intro = cap('intro', [
    'Step one of three',
    'Report a problem',
    'Step two of three',
    'Follow your request',
    'Step three of three',
    'Book an appointment',
    ...chrome,
  ])
  const items = await diffFlow(
    [welcome, intro1, intro2, intro3, home],
    [welcome, intro, home],
    load,
  )
  assert.deepEqual(show(items), [
    'same welcome→welcome',
    'possible-merge intro-1+intro-2+intro-3→intro',
    'same home→home',
  ])

  // Two removed screens that share only the chrome with the added one.
  const tip1 = cap('tip-1', ['Tip one', ...chrome])
  const tip2 = cap('tip-2', ['Tip two', ...chrome])
  const settings = cap('settings', ['Settings', ...chrome])
  const profile = cap('profile', ['Profile', ...chrome])
  const other = await diffFlow([home, tip1, tip2, profile], [home, settings, profile], load)
  assert.deepEqual(show(other), [
    'same home→home',
    'removed tip-1',
    'removed tip-2',
    'added settings',
    'same profile→profile',
  ])
})

test('1 → 2 is a possible split', async () => {
  const home = cap('home', ['Home'])
  const done = cap('done', ['Done'])
  const contact = cap('contact', [
    'How can we reach you?',
    'Phone number',
    'We will call you',
    'Email address',
    'We will write to you',
  ])
  const phone = cap('phone', ['Phone number', 'We will call you'])
  const email = cap('email', ['Email address', 'We will write to you'])
  const items = await diffFlow([home, contact, done], [home, phone, email, done], load)
  assert.deepEqual(show(items), [
    'same home→home',
    'possible-split contact→phone+email',
    'same done→done',
  ])
})

test('replaces: wins over the texts', async () => {
  const home = cap('home', ['Home'])
  const done = cap('done', ['Done'])
  const tutorial = cap('tutorial', ['How it works', 'Swipe to learn more'])
  const help = cap('help', ['Help center', 'Questions and answers'], ['tutorial'])
  const items = await diffFlow([home, tutorial, done], [home, help, done], load)
  assert.deepEqual(show(items), ['same home→home', 'renamed tutorial→help', 'same done→done'])
  const renamed = items[1]
  assert.ok(renamed?.kind === 'renamed')
  assert.equal(renamed.similarity, 0)
})

test('a replaces: on the first of several steps on one screen still wins', async () => {
  const intro = cap('intro', ['Welcome'], ['intro-1', 'intro-2'])
  const introAgain = cap('intro', ['Welcome'])
  const items = await diffFlow(
    [cap('intro-1', ['One']), cap('intro-2', ['Two'])],
    [intro, introAgain],
    load,
  )
  assert.deepEqual(show(items), ['possible-merge intro-1+intro-2→intro'])
})
