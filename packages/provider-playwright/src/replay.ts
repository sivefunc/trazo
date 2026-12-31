// A standalone script that replays one session's steps with the same locators, so a failure
// can be rerun by hand with `node replay-<target>.mjs`. Steps arrive as they ran, with their
// values already filled in.

import {
  type Action,
  held,
  type ResolvedStep,
  type ScreenExpect,
  type Selector,
  uploadPath,
} from '@trazo/format'
import { dropFiles } from './drop.ts'
import { HOLD_MS, SWIPE_STEPS, swipeEnd } from './gesture.ts'
import {
  blurPassword,
  isPassword,
  LISTED_GRACE_MS,
  LISTED_TEXT,
  listedText,
  ON_SCREEN,
  onScreen,
  toItsHolder,
  typeSecret,
  writeStorage,
} from './locate.ts'

export interface ReplaySetup {
  target: string
  base: string
  viewport: { width: number; height: number }
  mobile: boolean
  configDir: string
  reducedMotion?: boolean // the run's `animations: off`
  /** What each flow's relaunch granted (`browserPermissions`), in order; left out: nothing. */
  permissions?: readonly string[][]
}

const j = (v: unknown) => JSON.stringify(v)

/** `grace`: for what acts on the element, as `locate` has it. */
function loc(selector: Selector, grace = 0): string {
  const wait = grace ? `, ${grace}` : ''
  if (typeof selector === 'string') return `byText(${j(selector)}${wait})`
  if ('contains' in selector) return `byPiece(${j(selector.contains)})`
  if (!('id' in selector)) return `byText(${j(selector.text)}${wait})`
  if (selector.text === undefined) return `byId(${j(selector.id)})`
  return `(await either(${j(selector.id)}, ${j(selector.text)}${wait}))`
}

/** A secret reaches the replay hidden as `<secret NAME>`: the file reads it from the environment instead. */
const SECRET = /<secret ([A-Za-z_][A-Za-z0-9_]*)>/g
function typed(text: string): string {
  const parts = text.split(SECRET) // odd indexes are names
  if (parts.length === 1) return j(text)
  return parts
    .map((part, i) => (i % 2 ? `(process.env[${j(part)}] ?? '')` : j(part)))
    .filter((part) => part !== '""')
    .join(' + ')
}

function action(
  a: Action,
  configDir: string,
  height: number,
  join: (path: string) => string,
): string {
  if (a === 'back' || 'back' in a) return 'await page.goBack()'
  if ('tap' in a) return `await tapOn(${loc(a.tap, LISTED_GRACE_MS)})`
  if ('click' in a) return `await tapOn(${loc(a.click, LISTED_GRACE_MS)})`
  if ('longPress' in a) {
    const { on, hold = HOLD_MS } = held(a.longPress)
    return `await tapOn(${loc(on, LISTED_GRACE_MS)}, ${hold})`
  }
  if ('swipe' in a) {
    if (typeof a.swipe === 'object')
      return `await swipe(${loc(a.swipe.on, LISTED_GRACE_MS)}, ${j(a.swipe.direction)})`
    // A bare swipe up or down scrolls, as in the run: the wheel, a swipe up moving the page down.
    if (a.swipe === 'up' || a.swipe === 'down')
      return `await page.mouse.move(page.viewportSize().width / 2, page.viewportSize().height / 2); await page.mouse.wheel(0, ${a.swipe === 'up' ? '' : '-'}${Math.round(height * 0.8)})`
    return `await swipe(null, ${j(a.swipe)})`
  }
  if ('type' in a)
    return `await typeInto(${loc(a.type.into, LISTED_GRACE_MS)}, ${typed(a.type.text)})`
  if ('scroll' in a) {
    if (typeof a.scroll === 'object')
      return `await ${loc(a.scroll.to, LISTED_GRACE_MS)}.scrollIntoViewIfNeeded()`
    return `await page.mouse.move(page.viewportSize().width / 2, page.viewportSize().height / 2); await page.mouse.wheel(0, ${a.scroll === 'down' ? '' : '-'}${Math.round(height * 0.8)})`
  }
  if ('upload' in a) {
    const file = uploadPath(configDir, a.upload.file)
    return `await Promise.all([page.waitForEvent('filechooser').then((c) => c.setFiles(${j(file)})), tapOn(${loc(a.upload.into, LISTED_GRACE_MS)})])`
  }
  if ('drop' in a)
    return `await dropOn(${loc(a.drop.on, LISTED_GRACE_MS)}, ${j(uploadPath(configDir, a.drop.file))})`
  if ('restart' in a) return 'await newPage(base)'
  if ('link' in a) return `await newPage(${j(join(a.link.path))}, 'domcontentloaded')`
  if ('wait' in a) {
    const w = a.wait
    if ('ms' in w) return `await page.waitForTimeout(${w.ms})`
    return `await ${loc(w.for)}.waitFor({ state: 'visible', timeout: ${w.timeout ?? 15000} })`
  }
  return `throw new Error(${j(`Not supported on the web: ${Object.keys(a)[0]}.`)})`
}

function expectation(e: ScreenExpect): string {
  const timeout = e.timeout ?? 15000
  if ('visible' in e)
    return `await ${loc(e.visible)}.waitFor({ state: 'visible', timeout: ${timeout} })`
  if ('notVisible' in e) {
    const sel = e.notVisible
    const hidden =
      typeof sel === 'object' && 'id' in sel && sel.text !== undefined
        ? `anyOf(${j(sel.id)}, ${j(sel.text)})`
        : loc(sel)
    return `await ${hidden}.waitFor({ state: 'hidden', timeout: ${timeout} })`
  }
  return `await textEquals(${loc(e.text.of)}, ${j(e.text.equals)}, ${timeout})`
}

/** A function's source; Node's type stripping leaves blanks where its types were, on the first line. */
function source(fn: (...args: never[]) => unknown): string {
  return String(fn).replace(/^[^\n]*/, (line) =>
    line.replace(/\s+(?=[,)])/g, '').replace(/\)\s+\{/, ') {'),
  )
}

/**
 * The replay file's password rule, as the provider has it (spec 6.3): a password field gets its
 * value without focus, is never tapped, and a focus the page gives one is taken away. The in-page
 * functions are the provider's own (locate.ts), written as source.
 */
export const passwordHelpers = `const isPassword = ${source(isPassword)}
const typeSecret = ${source(typeSecret)}
const blurPassword = ${source(blurPassword)}
const toItsHolder = ${source(toItsHolder)}
const writeStorage = ${source(writeStorage)}
// A password field gets its value set, never the focus; any other field is filled.
async function typeInto(locator, text) {
  if (await locator.evaluate(typeSecret, text)) return
  await locator.fill(text)
}
async function tapOn(locator, hold = 0) {
  if (await locator.evaluate(isPassword)) throw new Error('Trazo never taps a password field; type into it.')
  // As the run: the element is looked up again every 2 s, a tab that changes can leave the first one unreachable.
  const until = Date.now() + 15000
  for (;;) {
    try {
      const timeout = Math.max(1, Math.min(until - Date.now(), 2000 + hold))
      // A label that takes no pointer: a finger on it presses what holds it.
      const through = await locator.evaluate(toItsHolder, undefined, { timeout }).catch(() => false)
      return await locator.click({ delay: hold, timeout, ...(through ? { force: true } : {}) })
    } catch (e) {
      if (e?.name !== 'TimeoutError' || until - Date.now() <= 0) throw e
    }
  }
}
// After every action: a password field the page focused itself loses the focus, and the replay stops.
async function guard(what) {
  const focused = await page.evaluate(blurPassword)
  if (focused) throw new Error(what + ': the page gave the focus to ' + focused + ', a password field; it was taken away.')
}`

export function replayScript(flows: ResolvedStep[][], setup: ReplaySetup): string {
  const join = (path: string) => `${setup.base.replace(/\/$/, '')}/${path.replace(/^\//, '')}`
  const body: string[] = []
  const steps = flows.flatMap((list, n) => list.map((s, i) => ({ ...s, first: i === 0, n })))
  for (const step of steps) {
    // Each flow starts fresh, with the permissions its run granted.
    if (step.first) {
      const grant = setup.permissions?.[step.n] ?? []
      body.push(
        '',
        '// A new flow starts fresh.',
        `await relaunch(${grant.length ? j(grant) : ''})`,
      )
    }
    body.push('', `// ${step.flow}, step ${step.index}${step.screen ? `: ${step.screen}` : ''}`)
    if (step.capture === false)
      body.push("// capture: false: the run read and kept nothing of this step's screen.")
    body.push(`console.log(${j(`step ${step.index}${step.screen ? ` ${step.screen}` : ''}`)})`)
    body.push(`await guard('Before the step')`)
    if (step.open !== undefined || step.localStorage !== undefined) {
      // As the provider: the pairs go into the opened page as it starts, once.
      const go =
        step.open === undefined ? 'await page.reload()' : `await page.goto(${j(join(step.open))})`
      if (step.localStorage === undefined) body.push(go)
      else
        body.push(
          '{',
          `  const once = await page.addInitScript(writeStorage, ${j(step.localStorage)})`,
          `  try { ${go} } finally { await once.dispose() }`,
          '}',
        )
      body.push(`await guard('Opening the page')`)
    }
    for (const [i, a] of (step.do ?? []).entries()) {
      body.push(action(a, setup.configDir, setup.viewport.height, join))
      body.push(`await guard(${j(`Action ${i + 1}`)})`)
    }
    for (const e of step.expect ?? []) if (!('status' in e)) body.push(expectation(e))
  }

  const names = [
    ...new Set([...body.join('\n').matchAll(/process\.env\["([^"]+)"\]/g)].map((m) => m[1])),
  ]
  const secrets = names.length
    ? `// Typed secrets come from the environment, as in the run: set ${names.join(', ')} first.\n`
    : ''
  return `// Replays the "${setup.target}" steps of a Trazo run. Run with: node <this file>
// Needs the playwright package next to it, and the same servers running.
${secrets}import { chromium, selectors } from 'playwright'

const base = ${j(setup.base)}
// Only what a person can see across the window: a pager's other pages are mounted beside it, and a
// visited tab can stay laid out under the one shown.
await selectors.register(${j(ON_SCREEN)}, ${source(onScreen)})
await selectors.register(${j(LISTED_TEXT)}, ${source(listedText)})
const browser = await chromium.launch({ headless: process.env.TRAZO_HEADED !== '1' })
let context
let page

const pattern = (t) => new RegExp('^' + t.replace(/[.*+?^\${}()|[\\]\\\\/]/g, '\\\\$&') + '$', 'i')
const shown = (l) => l.and(page.locator(${j(`${ON_SCREEN}=*`)})).filter({ visible: true })
const seen = (l) => shown(l).first()
const byId = (id) => seen(page.getByTestId(id))
// By its whole text; with none that shows, by a piece of an element's text; with none either, a field by its placeholder,
// and last a control that shows no text by its name.
// \`grace\`: how long those have to be there before something acts on them, in case the whole one is still to come.
const listed = (kind, grace, t) =>
  page.locator(${j(`${LISTED_TEXT}=`)} + [kind, grace, encodeURIComponent(t.replace(/\\p{Surrogate}/gu, '\\ufffd')).replaceAll("'", '%27')].join(','))
const anyText = (t, grace) => {
  const whole = page.getByText(pattern(t))
  const pieceNow = listed('piece', 0, t)
  const fieldNow = listed('field', 0, t)
  const noWhole = page.locator(':root').filter({ has: pieceNow.or(fieldNow).or(listed('name', 0, t)) }).filter({ hasNot: shown(whole) })
  const noPiece = noWhole.filter({ hasNot: shown(pieceNow) })
  const noField = noPiece.filter({ hasNot: shown(fieldNow) })
  return whole.or(noWhole.locator(listed('piece', grace, t))).or(noPiece.locator(listed('field', grace, t))).or(noField.locator(listed('name', grace, t)))
}
const byText = (t, grace = 0) => seen(anyText(t, grace))
// \`{ contains }\`: the smallest element that shows a text with the piece in it.
const byPiece = (t) => seen(listed('holds', 0, t))
async function either(id, t, grace = 0) {
  try {
    await byId(id).waitFor({ state: 'visible', timeout: 2000 })
    return byId(id)
  } catch {
    return byText(t, grace)
  }
}
const anyOf = (id, t) => seen(page.getByTestId(id).or(anyText(t, 0)))
async function textEquals(locator, want, timeout) {
  const until = Date.now() + timeout
  for (;;) {
    const got = await locator.evaluate((el) => ('value' in el ? el.value : el.innerText).replace(/\\s+/g, ' ').trim())
    if (got === want) return
    if (Date.now() > until) throw new Error('Read "' + got + '", not "' + want + '".')
    await new Promise((r) => setTimeout(r, 250))
  }
}
${passwordHelpers}
const swipeEnd = ${source(swipeEnd)}
// From the element's center (the viewport's for a bare direction) to 90 % or 10 % of the viewport.
async function swipe(locator, direction) {
  const viewport = page.viewportSize()
  let from = { x: viewport.width / 2, y: viewport.height / 2 }
  if (locator) {
    await locator.scrollIntoViewIfNeeded()
    const box = await locator.boundingBox()
    from = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  const to = swipeEnd(from, direction, viewport)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: ${SWIPE_STEPS} })
  await page.mouse.up()
  await page.evaluate(() => window.getSelection()?.removeAllRanges())
}
const dropFiles = ${source(dropFiles)}
// A file from the disk dropped on the element's middle, through a file input never put in the page.
async function dropOn(locator, file) {
  await locator.scrollIntoViewIfNeeded()
  const box = await locator.boundingBox()
  const input = await page.evaluateHandle(() => Object.assign(document.createElement('input'), { type: 'file' }))
  await input.setInputFiles(file)
  const why = await page.evaluate(dropFiles, { input, on: await locator.elementHandle(), x: box.x + box.width / 2, y: box.y + box.height / 2 })
  if (why) throw new Error('drop ' + file + ': ' + why)
}
// restart and link: the page closes and a new one opens in the same context (the app's data kept).
async function newPage(url, waitUntil = 'load') {
  await page.close()
  page = await context.newPage()
  await page.goto(url, { waitUntil })
}
async function relaunch(permissions = []) {
  await context?.close()
  context = await browser.newContext({ viewport: ${j(setup.viewport)}${setup.mobile ? ', deviceScaleFactor: 2, isMobile: true' : ''}${setup.reducedMotion ? ", reducedMotion: 'reduce'" : ''}, permissions })
  context.setDefaultTimeout(15000)
  page = await context.newPage()
  await page.goto(base)
}

try {${body.map((l) => (l === '' ? '' : `  ${l}`)).join('\n')}
  console.log('ok')
} finally {
  await browser.close()
}
`
}
