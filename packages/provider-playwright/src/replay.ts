// A standalone script that replays one session's steps with the same locators, so a failure
// can be rerun by hand with `node replay-<target>.mjs`. Steps arrive as they ran, with their
// values already filled in.

import { resolve as resolvePath } from 'node:path'
import type { Action, Expect, ResolvedStep, Selector } from '@trazo/format'

export interface ReplaySetup {
  target: string
  base: string
  viewport: { width: number; height: number }
  mobile: boolean
  configDir: string
}

const j = (v: unknown) => JSON.stringify(v)

function loc(selector: Selector): string {
  if (typeof selector === 'string') return `byText(${j(selector)})`
  if (!('id' in selector)) return `byText(${j(selector.text)})`
  if (selector.text === undefined) return `byId(${j(selector.id)})`
  return `(await either(${j(selector.id)}, ${j(selector.text)}))`
}

function action(a: Action, configDir: string, height: number): string {
  if (a === 'back' || 'back' in a) return 'await page.goBack()'
  if ('tap' in a) return `await ${loc(a.tap)}.click()`
  if ('click' in a) return `await ${loc(a.click)}.click()`
  if ('type' in a) return `await ${loc(a.type.into)}.fill(${j(a.type.text)})`
  if ('scroll' in a) {
    if (typeof a.scroll === 'object') return `await ${loc(a.scroll.to)}.scrollIntoViewIfNeeded()`
    return `await page.mouse.move(page.viewportSize().width / 2, page.viewportSize().height / 2); await page.mouse.wheel(0, ${a.scroll === 'down' ? '' : '-'}${Math.round(height * 0.8)})`
  }
  if ('upload' in a) {
    const file = resolvePath(configDir, a.upload.file)
    return `await Promise.all([page.waitForEvent('filechooser').then((c) => c.setFiles(${j(file)})), ${loc(a.upload.into)}.click()])`
  }
  if ('wait' in a) {
    return `await ${loc(a.wait.for)}.waitFor({ state: 'visible', timeout: ${a.wait.timeout ?? 15000} })`
  }
  return `throw new Error(${j(`Not supported on the web: ${Object.keys(a)[0]}.`)})`
}

function expectation(e: Expect): string {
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

export function replayScript(steps: ResolvedStep[], setup: ReplaySetup): string {
  const join = (path: string) => `${setup.base.replace(/\/$/, '')}/${path.replace(/^\//, '')}`
  const body: string[] = []
  let previous = Number.POSITIVE_INFINITY
  for (const step of steps) {
    // The index starts again at 1 with each flow, and each flow starts fresh.
    if (step.index <= previous) {
      body.push('', '// A new flow starts fresh.', 'await relaunch()')
    }
    previous = step.index
    body.push('', `// ${step.flow}, step ${step.index}${step.screen ? `: ${step.screen}` : ''}`)
    body.push(`console.log(${j(`step ${step.index}${step.screen ? ` ${step.screen}` : ''}`)})`)
    if (step.open !== undefined) body.push(`await page.goto(${j(join(step.open))})`)
    for (const a of step.do ?? []) body.push(action(a, setup.configDir, setup.viewport.height))
    for (const e of step.expect ?? []) body.push(expectation(e))
  }

  return `// Replays the "${setup.target}" steps of a Trazo run. Run with: node <this file>
// Needs the playwright package next to it, and the same servers running.
import { chromium } from 'playwright'

const base = ${j(setup.base)}
const browser = await chromium.launch({ headless: process.env.TRAZO_HEADED !== '1' })
let context
let page

const pattern = (t) => new RegExp('^' + t.replace(/[.*+?^\${}()|[\\]\\\\/]/g, '\\\\$&') + '$', 'i')
const byId = (id) => page.getByTestId(id).filter({ visible: true }).first()
const byText = (t) => page.getByText(pattern(t)).filter({ visible: true }).first()
async function either(id, t) {
  try {
    await byId(id).waitFor({ state: 'visible', timeout: 2000 })
    return byId(id)
  } catch {
    return byText(t)
  }
}
const anyOf = (id, t) =>
  page.getByTestId(id).or(page.getByText(pattern(t))).filter({ visible: true }).first()
async function textEquals(locator, want, timeout) {
  const until = Date.now() + timeout
  for (;;) {
    const got = await locator.evaluate((el) => ('value' in el ? el.value : el.innerText).replace(/\\s+/g, ' ').trim())
    if (got === want) return
    if (Date.now() > until) throw new Error('Read "' + got + '", not "' + want + '".')
    await new Promise((r) => setTimeout(r, 250))
  }
}
async function relaunch() {
  await context?.close()
  context = await browser.newContext({ viewport: ${j(setup.viewport)}${setup.mobile ? ', deviceScaleFactor: 2, isMobile: true' : ''} })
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
