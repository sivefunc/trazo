// What a text selector finds, on a page in a real headless Chromium. A defect here is a selector copied
// from the element tree that times out on a page that plainly shows it.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Action, Expect } from '@trazo/format'
import { playwrightProvider } from '../src/index.ts'

/** Runs `use` with a function that does one step on `page`, and answers whether it passed and its error. */
async function onPage(
  page: string,
  use: (step: (s: { do?: Action[]; expect?: Expect[] }) => Promise<string>) => Promise<void>,
): Promise<void> {
  const server = createServer((_q, s) => {
    s.setHeader('content-type', 'text/html; charset=utf-8')
    s.end(`<!doctype html><title>t</title>${page}`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const runDir = mkdtempSync(join(tmpdir(), 'trazo-text-'))
  const session = await playwrightProvider().start(
    { name: 'app', kind: 'app', web: `http://127.0.0.1:${port}/` },
    'web',
    { runDir, configDir: runDir, log: () => {} },
  )
  try {
    await session.relaunch()
    let index = 0
    await use(async (s) => {
      index += 1
      const at = { file: 'f.flow.yaml', line: 1, col: 1 }
      const r = await session.step({ on: 'app', flow: 'f', index, at, ...s }, {})
      return r.ok ? 'ok' : (r.error ?? 'failed')
    })
  } finally {
    await session.stop()
    server.close()
    rmSync(runDir, { recursive: true, force: true })
  }
}

test('a field is found by the placeholder it shows, and no longer once something is typed', async () => {
  const page = `<input placeholder="Search a city" oninput="document.querySelector('p').textContent = this.value">
<p data-testid="typed"></p>`
  await onPage(page, async (step) => {
    const typed = await step({
      do: [{ type: { into: 'search a city', text: 'Lima' } }],
      expect: [{ text: { of: { id: 'typed' }, equals: 'Lima' } }, { notVisible: 'Search a city' }],
    })
    assert.equal(typed, 'ok')
  })
})

test('a label that says the same as the placeholder of its field is still the one found', async () => {
  const page = `<p onclick="document.querySelector('b').textContent = 'label'">Name</p>
<input placeholder="Name" onclick="document.querySelector('b').textContent = 'field'"><b data-testid="hit">none</b>`
  await onPage(page, async (step) => {
    const hit = await step({
      do: [{ tap: 'Name' }],
      expect: [{ text: { of: { id: 'hit' }, equals: 'label' } }],
    })
    assert.equal(hit, 'ok')
  })
})

test('an element with text beside a child is found by that piece, as the tree gives it, or whole', async () => {
  const page = `<button onclick="document.querySelector('p').textContent = 'orders'">Orders <span>3</span></button>
<dl><dd>$450 >> it's "net"<span>Monthly</span></dd></dl><p data-testid="hit">none</p>`
  await onPage(page, async (step) => {
    const piece = await step({
      do: [{ tap: 'orders' }],
      expect: [
        { text: { of: { id: 'hit' }, equals: 'orders' } },
        { visible: 'Orders 3' },
        { visible: '3' },
      ],
    })
    assert.equal(piece, 'ok')
    // Characters that mean something in a selector string are taken literally.
    assert.equal(await step({ expect: [{ visible: '$450 >> it\'s "net"' }] }), 'ok')
  })
})

test('the piece of a text that no element shows alone is not found', async () => {
  await onPage('<button>Orders <span>3</span></button>', async (step) => {
    assert.equal(await step({ expect: [{ notVisible: 'Order' }] }), 'ok')
  })
})

test('a button with the same words as an empty field above it is the one found, not the field', async () => {
  const page = `<input placeholder="Search" onclick="document.querySelector('p').textContent = 'field'">
<button onclick="document.querySelector('p').textContent = 'button'">Search</button><p data-testid="hit">none</p>`
  await onPage(page, async (step) => {
    const hit = await step({
      do: [{ tap: 'Search' }],
      expect: [{ text: { of: { id: 'hit' }, equals: 'button' } }],
    })
    assert.equal(hit, 'ok')
    // A tap waits for the whole one; what is read does not, so this is the order itself.
    assert.equal(
      await step({ expect: [{ text: { of: 'Search', equals: 'Search' }, timeout: 1000 }] }),
      'ok',
    )
  })
})

test('an element that reads the text whole is found before one that has it beside a child', async () => {
  const page = `<button onclick="document.querySelector('p').textContent = 'tab'">Orders <span>3</span></button>
<a onclick="document.querySelector('p').textContent = 'link'">Orders</a><p data-testid="hit">none</p>`
  await onPage(page, async (step) => {
    const hit = await step({
      do: [{ tap: 'Orders' }],
      expect: [{ text: { of: { id: 'hit' }, equals: 'link' } }],
    })
    assert.equal(hit, 'ok')
    assert.equal(
      await step({ expect: [{ text: { of: 'Orders', equals: 'Orders' }, timeout: 1000 }] }),
      'ok',
    )
  })
})

test('a screen kept mounted out of use does not take the text from the field that shows', async () => {
  const page = `<div inert><button>Search</button></div><button style="display:none">Search</button>
<input placeholder="Search" oninput="document.querySelector('p').textContent = this.value"><p data-testid="typed"></p>`
  await onPage(page, async (step) => {
    const typed = await step({
      do: [{ type: { into: 'Search', text: 'Lima' } }],
      expect: [{ text: { of: { id: 'typed' }, equals: 'Lima' } }],
    })
    assert.equal(typed, 'ok')
  })
})

/** A page that says which of its elements was pressed; `later` shows up `ms` after it opens. */
const pressed = (
  first: string,
  later = '',
  ms = 0,
) => `${first}<div id="later"></div><p data-testid="hit">none</p>
<script>const hit = (t) => { document.querySelector('[data-testid=hit]').textContent = t }
setTimeout(() => { document.getElementById('later').innerHTML = ${JSON.stringify(later)} }, ${ms})</script>`

async function taps(page: string, text: string, want: string): Promise<void> {
  await onPage(page, async (step) => {
    const hit = await step({
      do: [{ tap: text }],
      expect: [{ text: { of: { id: 'hit' }, equals: want }, timeout: 1000 }],
    })
    assert.equal(hit, 'ok')
  })
}

test('a tap waits for the button that shows up after a field or a tab with the same words', async () => {
  const button = `<button onclick="hit('button')">Search</button>`
  await taps(
    pressed(`<input placeholder="Search" onclick="hit('field')">`, button, 600),
    'Search',
    'button',
  )
  const tab = `<button onclick="hit('tab')">Search <b>3</b></button>`
  await taps(pressed(tab, button, 600), 'Search', 'button')
})

test('every element the text match finds goes before a field: a reset button, one with no box of its own', async () => {
  const field = `<input placeholder="Clear" onclick="hit('field')">`
  await taps(
    pressed(`<form>${field}<input type="reset" value="Clear" onclick="hit('reset')"></form>`),
    'Clear',
    'reset',
  )
  await taps(
    pressed(`${field}<div style="display: contents" onclick="hit('contents')">Clear</div>`),
    'Clear',
    'contents',
  )
})

test('a text nobody can reach does not hide the field: the title of a drawing, a twin under another screen', async () => {
  const at = 'position: absolute; top: 200px; left: 0; width: 90px; height: 40px'
  const page = `<svg><title>Find</title></svg><button data-testid="a" style="${at}">Find</button>
<button data-testid="a" style="${at}; z-index: 1">Other</button><input placeholder="Find" onclick="hit('field')">`
  await taps(pressed(page), 'Find', 'field')
})

test('a screen is not said to be gone while its field or its tab still shows', async () => {
  await onPage('<input placeholder="Search"><button>Orders <b>3</b></button>', async (step) => {
    for (const text of ['Search', 'Orders'])
      assert.match(await step({ expect: [{ notVisible: text, timeout: 300 }] }), /still visible/)
  })
})

test('a text is found whatever spaces the page writes it with, after one that has it as it is', async () => {
  const page = `<h1>Welcome&nbsp;back</h1><button onclick="hit('price')">
  ($1&#8239;250)&nbsp;net
</button><button onclick="hit('no-break')">Pay&nbsp;now</button><button onclick="hit('plain')">Pay now</button>`
  await onPage(pressed(page), async (step) => {
    for (const [text, hit] of [
      ['($1 250) net', 'price'],
      ['Pay\u00a0now', 'no-break'],
      ['Pay now', 'plain'],
    ] as const)
      assert.equal(
        await step({
          do: [{ tap: text }],
          expect: [
            { text: { of: { id: 'hit' }, equals: hit } },
            { visible: 'Welcome back' },
            { notVisible: 'Welcomeback' },
          ],
        }),
        'ok',
      )
  })
})

const icon = '<svg width="16" height="16"><title>Drawing</title></svg>'

test('a control that shows no text is found by the name the page gives it, one that shows some is not', async () => {
  const page = `<b id="far" hidden>Archive</b><span title="Print it">Later</span>
<button aria-label="Save the draft" onclick="hit('wrong')">Save</button>
<div aria-hidden="true"><button aria-label="Send" onclick="hit('hidden')">${icon}</button></div>
<button aria-label="Send" title="Ctrl + Enter" onclick="hit('send')">${icon}</button>
<button title="Approve all" onclick="hit('approve')"><i aria-hidden="true">done</i></button>
<button aria-labelledby="far" aria-label="Other" onclick="hit('archive')">\u{e123}</button>
<input aria-label="Amount" value="5" oninput="hit(this.value)">`
  await onPage(pressed(page), async (step) => {
    for (const [name, hit] of [
      ['send', 'send'],
      ['Approve all', 'approve'],
      ['Archive', 'archive'],
    ])
      assert.equal(
        await step({
          do: [{ tap: name as string }],
          expect: [{ text: { of: { id: 'hit' }, equals: hit as string } }],
        }),
        'ok',
      )
    assert.equal(
      await step({
        do: [{ type: { into: 'Amount', text: '7' } }],
        expect: [
          { text: { of: { id: 'hit' }, equals: '7' } },
          ...['Save the draft', 'Ctrl + Enter', 'Other', 'Print it'].map((notVisible) => ({
            notVisible,
          })),
        ],
      }),
      'ok',
    )
  })
})

test('a name never takes a tap from what shows the text: a button that comes later, a tab, a field', async () => {
  const named = `<button aria-label="Search" onclick="hit('icon')">${icon}</button>`
  await taps(
    pressed(named, `<button onclick="hit('button')">Search</button>`, 600),
    'Search',
    'button',
  )
  await taps(
    pressed(`${named}<button onclick="hit('tab')">Search <b>3</b></button>`),
    'Search',
    'tab',
  )
  await taps(
    pressed(`${named}<input placeholder="Search" onclick="hit('field')">`),
    'Search',
    'field',
  )
})

test('contains: the smallest element that shows the piece, not the page, and nothing that does not show', async () => {
  const page = `<script>const secret = 'in a script'</script>
<main onclick="document.querySelector('i').textContent = event.target.tagName">
<div><p>8:34</p><p>Hello,&nbsp;<b>Ana</b> (again)</p></div><p style="display:none">not shown</p></main><i data-testid="hit"></i>`
  await onPage(page, async (step) => {
    const found = await step({
      do: [{ tap: { contains: 'hello, ana (AGAIN' } }],
      expect: [
        { text: { of: { id: 'hit' }, equals: 'P' } },
        { text: { of: { contains: 'ana (' }, equals: 'Hello, Ana (again)' } },
        { notVisible: { contains: 'in a script' }, timeout: 500 },
        { notVisible: { contains: 'not shown' }, timeout: 500 },
        { notVisible: { contains: 'hello ana' }, timeout: 500 },
      ],
    })
    assert.equal(found, 'ok')
  })
})
