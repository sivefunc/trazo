// The helper's core on fake fibers and a fake clock: no phone. What a run would not show: a tap that
// passes on a covered button, a screen of a stack that is not on top answering for the one that is,
// and the helper's own requests keeping the app "busy" forever.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ACTION_QUIET_FRAMES,
  AgentError,
  type Env,
  idle,
  run,
  screen,
  SHEET_GONE_MS,
  SHEET_SLIDE_MS,
  tap,
  type,
} from '../src/agent.ts'
import { trackAlerts } from '../src/alerts.ts'
import { type Fiber, findItems, HOST_COMPONENT, HOST_TEXT } from '../src/fiber.ts'
import { count, isUpload, KEYBOARD_SLIDE_MS, slideOf } from '../src/idle.ts'

type Box = [number, number, number, number]
type Props = Record<string, unknown>

/** A native view with its box. */
const h = (type: string, props: Props, box: Box, ...children: Fiber[]): Fiber =>
  link(
    {
      tag: HOST_COMPONENT,
      type,
      memoizedProps: props,
      stateNode: { box },
      child: null,
      sibling: null,
      return: null,
    },
    children,
  )
/** A component of the app's code (a `Pressable`, a screen). */
const c = (props: Props, ...children: Fiber[]): Fiber =>
  link(
    {
      tag: 0,
      type: () => null,
      memoizedProps: props,
      stateNode: null,
      child: null,
      sibling: null,
      return: null,
    },
    children,
  )
const t = (text: string): Fiber => ({
  tag: HOST_TEXT,
  type: null,
  memoizedProps: text,
  stateNode: null,
  child: null,
  sibling: null,
  return: null,
})

function link(f: Fiber, children: Fiber[]): Fiber {
  f.child = children[0] ?? null
  children.forEach((k, i) => {
    k.return = f
    k.sibling = children[i + 1] ?? null
  })
  return f
}

function env(root: Fiber, over: Partial<Env> = {}): Env & { clock: () => number } {
  let clock = 0
  const e: Env = {
    roots: () => [
      link(
        {
          tag: 3,
          type: null,
          memoizedProps: null,
          stateNode: null,
          child: null,
          sibling: null,
          return: null,
        },
        [root],
      ),
    ],
    window: () => ({ width: 400, height: 800 }),
    measure: (s) => {
      const box = (s as { box?: Box } | null)?.box
      return box ? { x: box[0], y: box[1], width: box[2], height: box[3] } : undefined
    },
    focus: () => {},
    keyboard: () => undefined,
    requests: () => 0,
    timers: () => 0,
    frame: async () => {
      clock += 16
    },
    now: () => clock,
    sleep: async (ms) => {
      clock += ms
    },
    ...over,
  }
  return Object.assign(e, { clock: () => clock })
}

const button = (id: string, onPress: () => void, box: Box, more: Props = {}) =>
  c({ onPress, ...more }, h('RCTView', { testID: id }, box, h('RCTText', {}, box, t(id))))

test('the tree keeps native views with their ids and texts, and leaves out what a person cannot see', () => {
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    h(
      'RNSScreenStack',
      {},
      [0, 0, 400, 800],
      h(
        'RNSScreen',
        { activityState: 0 },
        [0, 0, 400, 800],
        h('RCTText', { testID: 'old' }, [0, 0, 100, 20], t('Antes')),
      ),
      h(
        'RNSScreen',
        { activityState: 2 },
        [0, 0, 400, 800],
        h('RCTText', { testID: 'title' }, [0, 0, 100, 20], t('Hola '), t('Ana')),
        h('RCTView', { testID: 'gone', style: [{ display: 'none' }] }, [0, 50, 10, 10]),
        h('RCTView', { accessibilityLabel: 'Cerrar', testID: 'x' }, [380, 0, 20, 20]),
      ),
    ),
  )
  const tree = screen(env(root)).node
  const ids: string[] = []
  const walk = (n: typeof tree) => {
    if (n.id) ids.push(`${n.id}:${n.text ?? ''}`)
    n.children.forEach(walk)
  }
  walk(tree)
  assert.deepEqual(ids, ['title:Hola Ana', 'x:Cerrar'])
  assert.deepEqual(tree.bounds, [0, 0, 400, 800])
})

test('a tap presses the nearest onPress up from where the finger lands, with the press events in order', async () => {
  const said: string[] = []
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    c(
      {
        onPressIn: () => said.push('in'),
        onPress: () => said.push('press'),
        onPressOut: () => said.push('out'),
      },
      h(
        'RCTView',
        { testID: 'seguir' },
        [0, 700, 400, 60],
        h('RCTText', {}, [150, 715, 100, 30], t('Seguir')),
      ),
    ),
  )
  await tap(env(root), { id: 'seguir' }, 1000)
  assert.deepEqual(said, ['in', 'press', 'out'])
  // By its text, too.
  await tap(env(root), 'seguir', 1000)
  assert.equal(said.filter((s) => s === 'press').length, 2)
  // A label that takes no touches: the finger lands on its button, which it presses.
  let pressed = 0
  const emoji = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    c(
      { onPress: () => pressed++ },
      h(
        'RCTView',
        {},
        [10, 10, 40, 40],
        h('RCTText', { pointerEvents: 'none' }, [14, 14, 32, 32], t('😀')),
      ),
    ),
  )
  await tap(env(emoji), '😀', 1000)
  assert.equal(pressed, 1)
})

test("the press says where it landed inside the button: react-native-gesture-handler's Pressable drops one that does not", async () => {
  // What its `PressableWithTouchable` does (3.3.0): the press in decides, by its point, whether the press counts.
  let inside = false
  let pressed = 0
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    c(
      {
        onPressIn: (e: { x?: number; y?: number }) => {
          inside = (e.x ?? 0) > 0 && (e.x ?? 0) < 360 && (e.y ?? 0) > 0 && (e.y ?? 0) < 64
        },
        onPress: () => {
          if (inside) pressed++
        },
      },
      h(
        'RNGestureHandlerButton',
        {},
        [20, 200, 360, 64],
        h('RCTText', {}, [70, 215, 100, 20], t('Resignation')),
      ),
    ),
  )
  await tap(env(root), 'Resignation', 1000)
  assert.equal(pressed, 1)
})

test('a covered button fails, naming what covers it; a sheet that leaves in time lets the tap through', async () => {
  let pressed = 0
  const sheet = h('RCTView', { testID: 'hoja' }, [0, 400, 400, 400])
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    button('enviar', () => pressed++, [0, 700, 400, 60]),
    sheet,
  )
  await assert.rejects(
    tap(env(root), { id: 'enviar' }, 500),
    /#enviar is covered at its center by #hoja/,
  )
  assert.equal(pressed, 0)
  // `pointerEvents: box-none` lets touches through to what is under it.
  const passThrough = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    button('enviar', () => pressed++, [0, 700, 400, 60]),
    h('RCTView', { pointerEvents: 'box-none' }, [0, 0, 400, 800]),
  )
  await tap(env(passThrough), { id: 'enviar' }, 500)
  assert.equal(pressed, 1)
  // The sheet goes away while the tap waits for its button.
  let looks = 0
  const e = env(root)
  const roots = e.roots
  e.roots = () => {
    looks++
    if (looks >= 3) sheet.memoizedProps = { testID: 'hoja', style: { display: 'none' } }
    return roots()
  }
  await tap(e, { id: 'enviar' }, 2000)
  assert.equal(pressed, 2)
})

test('a button under the keyboard fails until the app moves it above', async () => {
  let pressed = 0
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    button('seguir', () => pressed++, [0, 700, 400, 60]),
  )
  const keyboard = { x: 0, y: 500, width: 400, height: 300 }
  await assert.rejects(
    tap(env(root, { keyboard: () => keyboard }), { id: 'seguir' }, 300),
    /#seguir is under the keyboard/,
  )
  assert.equal(pressed, 0)
  await tap(env(root), { id: 'seguir' }, 300)
  assert.equal(pressed, 1)
})

test('a disabled button fails after the wait; one with no onPress is left to the device', async () => {
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    button('mandar', () => {}, [0, 0, 400, 60], { disabled: true }),
    h('RCTView', { testID: 'gesto' }, [0, 100, 400, 60]),
  )
  const e = env(root)
  await assert.rejects(tap(e, { id: 'mandar' }, 300), /#mandar is disabled/)
  assert.ok(e.clock() >= 300)
  const err = await tap(env(root), { id: 'gesto' }, 300).catch((x: unknown) => x)
  assert.ok(err instanceof AgentError && err.native, 'no press handler: the device taps it')
})

test("type leaves the text through the native field's onChange, after focusing it", async () => {
  const heard: unknown[] = []
  let focused = 0
  const input = h(
    'RCTSinglelineTextInputView',
    { testID: 'nombre', onChange: (e: unknown) => heard.push(e) },
    [0, 0, 400, 50],
  )
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    c({ onChangeText: () => heard.push('wrong') }, input),
  )
  await type(env(root, { focus: () => focused++ }), { id: 'nombre' }, 'Lucía Ensayo', 500)
  assert.equal(focused, 1)
  assert.equal(heard.length, 1)
  assert.equal((heard[0] as { nativeEvent: { text: string } }).nativeEvent.text, 'Lucía Ensayo')
  await assert.rejects(type(env(root), 'otro', 'x', 100), /"otro" is not on the screen/)
  // Boxes over a hidden field: not a field, so the device taps them and types, at once.
  const boxes = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    h('RCTView', { testID: 'pin-casillas' }, [0, 100, 400, 60]),
    h('RCTSinglelineTextInputView', { testID: 'pin', onChange: () => {} }, [0, 0, 1, 1]),
  )
  const e = env(boxes)
  const at = e.clock()
  await assert.rejects(
    type(e, { id: 'pin-casillas' }, '1234', 5000),
    (x: unknown) => x instanceof AgentError && x.native && /is not a text field/.test(x.message),
  )
  assert.equal(e.clock(), at, 'no wait')
})

test('idle waits for requests, short timers and a still tree; after its time it says what kept it busy', async () => {
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    h('RCTText', { testID: 'a' }, [0, 0, 10, 10], t('x')),
  )
  let requests = 2
  const e = env(root, { requests: () => requests })
  const busy = await idle(e, 200)
  assert.deepEqual(busy, { requests: 2, timers: 0, moving: false })
  requests = 0
  assert.equal(await idle(e, 200), undefined)
  // A tree that moves on every frame is not idle.
  let y = 0
  const moving = env(root, { measure: () => ({ x: 0, y: y++, width: 10, height: 10 }) })
  assert.equal((await idle(moving, 100))?.moving, true)
  // `run` answers a tree with what kept the app busy.
  const answer = (await run(env(root, { requests: () => 1 }), { cmd: 'tree', idleMs: 50 })) as {
    busy?: { requests: number }
  }
  assert.equal(answer.busy?.requests, 1)
  // And with what it waited on, frame by frame, when it waited at all.
  let frames = 0
  const waits = env(root, { timers: () => (frames++ < 3 ? 1 : 0), longestTimer: () => 800 })
  const read = (await run(waits, { cmd: 'tree', idleMs: 500 })) as {
    busy?: unknown
    waited?: { frames: number; timers: number; requests: number; moving: number; timerMs: number }
  }
  assert.equal(read.busy, undefined)
  assert.deepEqual(read.waited, { frames: 4, requests: 0, timers: 3, moving: 0, timerMs: 800 })
  const still = (await run(env(root), { cmd: 'tree', idleMs: 500 })) as { waited?: unknown }
  assert.equal(still.waited, undefined)
})

test('a read says how long the screen has been the same, from the start of a read when it changed unseen', async () => {
  let y = 0
  const root = () =>
    h('RCTView', {}, [0, 0, 400, 800], h('RCTText', { testID: 'a' }, [0, y, 10, 10], t('x')))
  let tree = root()
  const e = env(tree, {})
  const read = async () =>
    ((await run(e, { cmd: 'tree', idleMs: 500 })) as { stillMs: number }).stillMs
  // The first read knows nothing before it: one frame.
  assert.equal(await read(), 16)
  // Nothing changed: the time adds up across reads and what happens between them.
  await e.sleep(300)
  assert.equal(await read(), 332)
  // It changed between reads, at a time not seen: counted from the start of this read.
  y = 50
  tree = root()
  e.roots = env(tree).roots
  assert.equal(await read(), 16)
})

test("the app's requests count, also through a fetch set later; the helper's own do not", async () => {
  let sent = 0
  class XHR {
    private listeners: (() => void)[] = []
    addEventListener(_: string, f: () => void) {
      this.listeners.push(f)
    }
    send() {
      sent++
      setImmediate(() => {
        for (const f of this.listeners) f()
      })
    }
  }
  const g = {
    fetch: async () => {
      new XHR().send()
      return { status: 200, json: async () => ({}), text: async () => '' }
    },
    setTimeout: globalThis.setTimeout as unknown as (f: () => void, ms?: number) => unknown,
    clearTimeout: globalThis.clearTimeout as unknown as (id: unknown) => void,
    XMLHttpRequest: XHR as unknown as {
      prototype: { send: () => void; addEventListener: () => void }
    },
  }
  const counters = count(g as never)
  const pending = (g.fetch as () => Promise<unknown>)()
  assert.ok(counters.requests() >= 1)
  await pending
  await new Promise((r) => setImmediate(r))
  assert.equal(counters.requests(), 0)
  // The app (Expo) sets its own fetch later: still counted.
  g.fetch = async () => ({ status: 200, json: async () => ({}), text: async () => '' })
  const later = (g.fetch as () => Promise<unknown>)()
  assert.equal(counters.requests(), 1)
  await later
  assert.equal(counters.requests(), 0)
  // The helper's own fetch: not counted, also through XMLHttpRequest.
  const own = counters.fetch?.('http://127.0.0.1:1/agent/next')
  assert.equal(counters.requests(), 0)
  await own
  assert.equal(sent, 2)
  // Short timers count until they run or are cleared; long ones never.
  const a = g.setTimeout(() => {}, 100)
  const b = g.setTimeout(() => {}, 5000)
  assert.equal(counters.timers(), 1)
  assert.equal(counters.longestTimer(), 100)
  g.clearTimeout(a)
  g.clearTimeout(b)
  assert.equal(counters.timers(), 0)
  assert.equal(counters.longestTimer(), 0)
})

test('a label on the screen under the top one: the tap presses the one on top', async () => {
  const said: string[] = []
  const under = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    button('continuar', () => said.push('under'), [0, 700, 400, 60]),
  )
  const top = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    button('continuar', () => said.push('top'), [0, 600, 400, 60]),
  )
  const root = h('RCTView', {}, [0, 0, 400, 800], under, top)
  await tap(env(root), { id: 'continuar' }, 300)
  assert.deepEqual(said, ['top'])
  // Nothing by that name in the app's tree: the device may have it (a native header, an alert).
  const err = await tap(env(root), 'Permitir', 100).catch((e: unknown) => e)
  assert.ok(err instanceof AgentError && err.native)
})

test('type hands the field its own event count, so iOS takes the text', async () => {
  let got: unknown
  const input = h(
    'RCTSinglelineTextInputView',
    { testID: 'pin', mostRecentEventCount: 7, onChange: (e: unknown) => (got = e) },
    [0, 0, 400, 50],
  )
  await type(env(h('RCTView', {}, [0, 0, 400, 800], input)), { id: 'pin' }, '1234', 300)
  assert.equal((got as { nativeEvent: { eventCount: number } }).nativeEvent.eventCount, 7)
})

test('a row in a Modal is on top of the tab bar that comes later in the tree', async () => {
  let pressed = 0
  const modal = h(
    'RCTModalHostView',
    {},
    [0, 0, 400, 800],
    h(
      'RCTView',
      { testID: 'hoja' },
      [0, 400, 400, 400],
      button('fila', () => pressed++, [0, 700, 400, 60]),
    ),
  )
  const tabs = h('RCTView', { testID: 'pestanas' }, [0, 720, 400, 80])
  const root = h('RCTView', {}, [0, 0, 400, 800], modal, tabs)
  await tap(env(root), { id: 'fila' }, 300)
  assert.equal(pressed, 1)
  // And the screen under an open modal is covered by it.
  const under = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    button('debajo', () => pressed++, [0, 100, 400, 60]),
    modal,
  )
  await assert.rejects(tap(env(under), { id: 'debajo' }, 200), /covered/)
})

test('a Modal still mounted but closed (visible false, iOS until it is dismissed) covers nothing', async () => {
  let pressed = 0
  const closed = h(
    'RCTModalHostView',
    { visible: false },
    [0, 0, 400, 800],
    h('RCTView', { testID: 'hoja' }, [0, 0, 400, 800]),
  )
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    button('debajo', () => pressed++, [0, 100, 400, 60]),
    closed,
  )
  await tap(env(root), { id: 'debajo' }, 200)
  assert.equal(pressed, 1)
})

test('type takes the field on top: a field covered by a sheet is passed over for the one in the sheet', async () => {
  const heard: string[] = []
  const field = (who: string, box: Box) =>
    h('RCTSinglelineTextInputView', { testID: 'nombre', onChangeText: () => heard.push(who) }, box)
  const under = h('RCTView', {}, [0, 0, 400, 800], field('under', [0, 100, 400, 50]))
  const sheet = h('RCTView', {}, [0, 0, 400, 800], field('sheet', [0, 300, 400, 50]))
  await type(env(h('RCTView', {}, [0, 0, 400, 800], under, sheet)), { id: 'nombre' }, 'x', 300)
  assert.deepEqual(heard, ['sheet'])
  // Covered and alone: it fails, naming what covers it.
  const alone = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    under,
    h('RCTView', { testID: 'sheet' }, [0, 0, 400, 800]),
  )
  await assert.rejects(
    type(env(alone), { id: 'nombre' }, 'x', 100),
    /covered at its center by #sheet/,
  )
})

test('type keeps no more than the field takes (maxLength), as the native field would', async () => {
  let got = ''
  const pin = h(
    'RCTSinglelineTextInputView',
    { testID: 'pin', maxLength: 4, onChangeText: (t: string) => (got = t) },
    [0, 0, 400, 50],
  )
  await type(env(h('RCTView', {}, [0, 0, 400, 800], pin)), { id: 'pin' }, '12345', 300)
  assert.equal(got, '1234')
})

test('a button outside a parent with overflow hidden takes no tap there', async () => {
  let pressed = 0
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    h(
      'RCTView',
      { style: { overflow: 'hidden' } },
      [0, 0, 400, 100],
      button('fuera', () => pressed++, [0, 150, 400, 40]),
    ),
  )
  await assert.rejects(tap(env(root), { id: 'fuera' }, 100), /#fuera is covered at its center/)
  assert.equal(pressed, 0)
})

test('a native stack shows its top screen only, and those under a transparent modal', () => {
  const s = (id: string, more: Props = {}) =>
    h(
      'RNSScreen',
      { activityState: 2, ...more },
      [0, 0, 400, 800],
      h('RCTText', { testID: id }, [0, 0, 100, 20], t(id)),
    )
  const ids = (stack: Fiber) => {
    const out: string[] = []
    const walk = (n: { id?: string; children: { id?: string; children: unknown[] }[] }) => {
      if (n.id) out.push(n.id)
      for (const k of n.children) walk(k as typeof n)
    }
    walk(screen(env(h('RCTView', {}, [0, 0, 400, 800], stack))).node)
    return out
  }
  // Pushed screens stay mounted at full size: only the top one is seen.
  assert.deepEqual(ids(h('RNSScreenStack', {}, [0, 0, 400, 800], s('a'), s('b'), s('c'))), ['c'])
  // A transparent modal on top lets the screen under it through, not the ones under that.
  assert.deepEqual(
    ids(
      h(
        'RNSScreenStack',
        {},
        [0, 0, 400, 800],
        s('a'),
        s('b'),
        s('m', { stackPresentation: 'transparentModal' }),
      ),
    ),
    ['b', 'm'],
  )
})

test('a read after a tap counts its stillness from its own start, not from before the tap', async () => {
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    button('abrir', () => {}, [0, 0, 400, 60]),
  )
  const e = env(root)
  const read = async () =>
    ((await run(e, { cmd: 'tree', idleMs: 500 })) as { stillMs: number }).stillMs
  await read()
  await e.sleep(1000)
  // A modal opened and closed between the two reads ends on the same screen: it was not still all along.
  await tap(e, { id: 'abrir' }, 100)
  assert.equal(await read(), 16)
})

test('while a native alert is up, reads, taps and typing go to the device; the alert counts until a button or a dismiss', async () => {
  const calls: unknown[][] = []
  const Alert = {
    alert: (...args: unknown[]) => calls.push(args),
    prompt: (...args: unknown[]) => calls.push(args),
  }
  const up = trackAlerts(Alert)
  Alert.alert('¿Borrar?')
  assert.equal(up(), 1)
  // No buttons: React Native's own OK, so its press is heard.
  const [, , buttons, options] = calls[0] as [
    unknown,
    unknown,
    { text: string; onPress: () => void }[],
    { onDismiss: () => void },
  ]
  assert.deepEqual(
    buttons.map((b) => b.text),
    ['OK'],
  )
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    button('borrar', () => {}, [0, 0, 400, 60]),
  )
  const e = env(root, { alerts: up })
  for (const p of [
    run(e, { cmd: 'tree' }),
    tap(e, { id: 'borrar' }, 100),
    type(e, 'x', 'y', 100),
  ]) {
    const err = await p.catch((x: unknown) => x)
    assert.ok(err instanceof AgentError && err.native)
  }
  buttons[0]?.onPress()
  options.onDismiss() // a second close of the same alert counts nothing
  assert.equal(up(), 0)
  // A prompt with a callback: its cancel closes it too; an alert's own call to prompt (iOS) is not a second one.
  Alert.prompt('Nombre', undefined, () => {})
  const [, , pb] = calls[1] as [unknown, unknown, { text: string; onPress: () => void }[]]
  assert.deepEqual(
    pb.map((b) => b.text),
    ['Cancel', 'OK'],
  )
  assert.equal(up(), 1)
  pb[0]?.onPress()
  assert.equal(up(), 0)
})

test('while the app is not in front (a system permission question over it), reads, taps and typing go to the device', async () => {
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    button('seguir', () => {}, [0, 0, 400, 60]),
  )
  let away = true
  const e = env(root, { away: () => away })
  for (const p of [
    run(e, { cmd: 'tree' }),
    tap(e, { id: 'seguir' }, 100),
    type(e, 'x', 'y', 100),
  ]) {
    const err = await p.catch((x: unknown) => x)
    assert.ok(err instanceof AgentError && err.native && /not in front/.test(err.message))
  }
  away = false
  await tap(e, { id: 'seguir' }, 100)
})

test('a scroll view clips what is scrolled out of it: a message under the header does not cover its back button', async () => {
  let back = 0
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    h(
      'RCTView',
      {},
      [0, 0, 400, 130],
      button('volver', () => back++, [0, 70, 40, 40]),
      // The list below the header, scrolled: its first message sits above its own box, under the header.
      h(
        'RCTScrollView',
        {},
        [0, 130, 400, 600],
        h(
          'RCTScrollContentView',
          {},
          [0, -400, 400, 1200],
          button('mensaje', () => {}, [0, 60, 400, 60]),
        ),
      ),
    ),
  )
  await tap(env(root), { id: 'volver' }, 100)
  assert.equal(back, 1)
  await assert.rejects(tap(env(root), { id: 'mensaje' }, 100), /#mensaje is covered at its center/)
})

test('a modal held inside a scroll view is a window of its own: its labels are not clipped by the scroll view', async () => {
  let pressed = 0
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    h(
      'RCTScrollView',
      {},
      [0, 0, 400, 200],
      h(
        'RCTModalHostView',
        { visible: true },
        [0, 0, 400, 800],
        c(
          { onPress: () => pressed++ },
          h(
            'RCTView',
            {},
            [0, 600, 400, 60],
            h('RCTText', { pointerEvents: 'none' }, [10, 610, 200, 40], t('Aceptar')),
          ),
        ),
      ),
    ),
  )
  await tap(env(root), 'Aceptar', 100)
  assert.equal(pressed, 1)
})

test('with the keyboard up, a tap in a scroll view that keeps the default only closes the keyboard, as a finger does', async () => {
  let pressed = 0
  let dismissed = 0
  const label = (keep?: string) =>
    h(
      'RCTView',
      {},
      [0, 0, 400, 800],
      h(
        'RCTScrollView',
        keep ? { keyboardShouldPersistTaps: keep } : {},
        [0, 0, 400, 500],
        c(
          { onPress: () => pressed++ },
          h('RCTText', { testID: 'rotulo' }, [10, 100, 200, 30], t('Teléfono')),
        ),
      ),
    )
  const keyboardUp = {
    keyboard: () => ({ x: 0, y: 500, width: 400, height: 300 }),
    dismissKeyboard: () => dismissed++,
  }
  await tap(env(label(), keyboardUp), { id: 'rotulo' }, 100)
  assert.deepEqual([pressed, dismissed], [0, 1])
  await tap(env(label('handled'), keyboardUp), { id: 'rotulo' }, 100)
  assert.deepEqual([pressed, dismissed], [1, 1])
  // No keyboard: an ordinary press.
  await tap(env(label()), { id: 'rotulo' }, 100)
  assert.deepEqual([pressed, dismissed], [2, 1])
})

test('the keyboard rule stops at a modal, at a scroll view that lets touches through, and passes a disabled button', async () => {
  let pressed = 0
  let dismissed = 0
  const keyboardUp = {
    keyboard: () => ({ x: 0, y: 500, width: 400, height: 300 }),
    dismissKeyboard: () => dismissed++,
  }
  const inScroll = (props: Record<string, unknown>, inner: ReturnType<typeof h>) =>
    h('RCTView', {}, [0, 0, 400, 800], h('RCTScrollView', props, [0, 0, 400, 500], inner))
  const boton = (more: Record<string, unknown> = {}) =>
    c({ onPress: () => pressed++, ...more }, h('RCTView', { testID: 'boton' }, [10, 100, 200, 40]))
  // A modal held inside the scroll view: its own window, its button pressed.
  await tap(
    env(
      inScroll({}, h('RCTModalHostView', { visible: true }, [0, 0, 400, 800], boton())),
      keyboardUp,
    ),
    { id: 'boton' },
    100,
  )
  assert.deepEqual([pressed, dismissed], [1, 0])
  // A scroll view with its pan responder off lets the touch through.
  await tap(
    env(inScroll({ disableScrollViewPanResponder: true }, boton()), keyboardUp),
    { id: 'boton' },
    100,
  )
  assert.deepEqual([pressed, dismissed], [2, 0])
  // A disabled button under the default rule: the finger only closes the keyboard.
  await tap(env(inScroll({}, boton({ disabled: true })), keyboardUp), { id: 'boton' }, 100)
  assert.deepEqual([pressed, dismissed], [2, 1])
})

test('the keyboard slides from its will event to its did event, and stops counting when a did never comes', () => {
  const listeners: Record<string, () => void> = {}
  let clock = 0
  const k = slideOf({ addListener: (e, f) => (listeners[e] = f) }, () => clock)
  assert.equal(k.moving(), false)
  listeners.keyboardWillShow?.()
  assert.equal(k.moving(), true)
  listeners.keyboardDidShow?.()
  assert.equal(k.moving(), false)
  listeners.keyboardWillHide?.()
  clock += KEYBOARD_SLIDE_MS
  assert.equal(k.moving(), false)
})

test('a tap answers once the app has been quiet for several frames and the keyboard stopped sliding', async () => {
  let frames = 0
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    button('seguir', () => {}, [0, 0, 400, 60]),
  )
  const e = env(root, {
    frame: async () => {
      frames++
    },
    // A request starts a few frames after the press, as a handler that awaits something first does.
    requests: () => (frames >= 3 && frames < 8 ? 1 : 0),
    keyboardMoving: () => frames < 12,
  })
  const r = (await run(e, { cmd: 'tap', selector: { id: 'seguir' }, ms: 100 })) as {
    waited: { frames: number; requests: number; keyboard?: number }
  }
  assert.ok(r.waited.requests > 0, 'it saw the request that started late')
  assert.ok(r.waited.keyboard && r.waited.keyboard > 0)
  assert.ok(frames >= 12 + ACTION_QUIET_FRAMES - 1, `quiet frames after the keyboard: ${frames}`)
})

test('settling stops at once when the app is not in front (a system dialog pauses its frames)', async () => {
  let frames = 0
  let away = false
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    button('pedir', () => (away = true), [0, 0, 400, 60]),
  )
  const e = env(root, {
    frame: async () => {
      frames++
    },
    requests: () => 1, // busy forever: only being away ends the wait
    away: () => away,
  })
  const before = e.clock()
  await run(e, { cmd: 'tap', selector: { id: 'pedir' }, ms: 100 })
  assert.ok(frames <= 2, `frames: ${frames}`)
  assert.equal(e.clock(), before)
})

test('a text field is marked as one in the tree, whatever its accessibility role', () => {
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    h(
      'RCTSinglelineTextInputView',
      { testID: 'buscar', accessibilityRole: 'search' },
      [0, 0, 400, 50],
    ),
    h('RCTView', { testID: 'caja' }, [0, 60, 400, 50]),
  )
  const kids = screen(env(root)).node.children[0]?.children ?? []
  assert.equal(kids[0]?.role, 'search')
  assert.equal(kids[0]?.input, true)
  assert.equal(kids[1]?.input, undefined)
})

test('an upload does not count as a request the screen waits for; text bodies do', async () => {
  assert.equal(isUpload(undefined), false)
  assert.equal(isUpload('{"a":1}'), false)
  assert.equal(isUpload(new URLSearchParams('a=1')), false)
  assert.equal(isUpload(new Uint8Array([1])), true)
  assert.equal(isUpload({ parts: [] }), true)
  let release: () => void = () => {}
  const g = {
    fetch: () => new Promise((r) => (release = () => r({}))),
    setTimeout: globalThis.setTimeout as unknown as (f: () => void, ms?: number) => unknown,
    clearTimeout: globalThis.clearTimeout as unknown as (id: unknown) => void,
  }
  const counters = count(g as never)
  const up = (g.fetch as (u: string, i: unknown) => Promise<unknown>)('http://x/subir', {
    method: 'POST',
    body: new Uint8Array([1]),
  })
  assert.equal(counters.requests(), 0)
  release()
  await up
  const json = (g.fetch as (u: string, i: unknown) => Promise<unknown>)('http://x/api', {
    method: 'POST',
    body: '{}',
  })
  assert.equal(counters.requests(), 1)
  release()
  await json
})

test('an image is marked with what it shows, whatever its accessibility role', () => {
  const root = h(
    'RCTView',
    {},
    [0, 0, 400, 800],
    h(
      'RCTImageView',
      { accessibilityRole: 'image', source: { uri: 'file:///foto-1.jpg' } },
      [0, 0, 100, 100],
    ),
    h(
      'ViewManagerAdapter_ExpoImage',
      { source: [{ uri: 'https://x/a.png' }, 7] },
      [0, 100, 100, 100],
    ),
  )
  const kids = screen(env(root)).node.children[0]?.children ?? []
  assert.equal(kids[0]?.role, 'image')
  assert.ok(kids[0]?.image && kids[1]?.image && kids[0].image !== kids[1].image)
  // Long sources that share a beginning still differ.
  const long = (end: string) =>
    screen(
      env(
        h(
          'RCTView',
          {},
          [0, 0, 400, 800],
          h(
            'RCTImageView',
            { source: { uri: `https://x/${'a'.repeat(300)}${end}` } },
            [0, 0, 1, 1],
          ),
        ),
      ),
    ).node.children[0]?.children[0]?.image
  assert.notEqual(long('1.jpg'), long('2.jpg'))
})

test('contains: the message inside a bubble that repeats it in its label, whatever its spaces; a blank piece is nothing', () => {
  const root = screen(
    env(
      h(
        'RCTView',
        { accessible: true, accessibilityLabel: 'You. 8:34. Hello,\n Ana (again). Sent' },
        [100, 100, 200, 60],
        h('RCTText', {}, [110, 110, 180, 20], t('Hello,\u00a0Ana (again)')),
      ),
    ),
  )
  const window = { width: 400, height: 800 }
  const found = findItems(root, { contains: 'hello, ana (AGAIN)' }, window)
  assert.deepEqual(
    found.map((i) => i.node.role),
    ['RCTText'],
  )
  assert.equal(findItems(root, { contains: '. Sent' }, window).length, 1)
  assert.equal(findItems(root, { contains: ' ' }, window).length, 0)
})

// Silent if wrong: UIKit drops the close, the tap counts as done, and an empty window takes every touch after it.
test('on iOS a press waits for a modal to be in, and for it to be gone; one with no animation and Android do not wait', async () => {
  /** Opens a sheet, picks the row that closes it, presses what is under it; answers when each press landed. */
  const pick = async (how: {
    ios?: boolean
    animationType?: string
    showAfter?: number // when iOS says the sheet is in, after its press
    unmounts?: boolean // the app takes it out of the tree at once
  }) => {
    const landed: number[] = []
    let shownAt: number | undefined
    let goneAt = Number.POSITIVE_INFINITY
    const sheet = h(
      'RCTModalHostView',
      { visible: true, animationType: how.animationType ?? 'slide' },
      [0, 0, 400, 800],
      button('row', () => close(), [0, 700, 400, 60]),
    )
    const page = h('RCTView', {}, [0, 0, 400, 800])
    const under = button('field', () => open(), [0, 100, 400, 60])
    link(page, [under])
    const e = env(page, {
      // React Native unmounts a closing one once iOS has dismissed it.
      window: () => {
        if (e.now() >= goneAt) link(page, [under])
        return { width: 400, height: 800 }
      },
      ...(how.ios === false
        ? {}
        : {
            sheetShownAt: () => (shownAt !== undefined && e.now() >= shownAt ? shownAt : undefined),
          }),
    })
    const open = () => {
      landed.push(e.now())
      if (landed.length > 1) return
      link(page, [under, sheet])
      if (how.showAfter !== undefined) shownAt = e.now() + how.showAfter
    }
    const close = () => {
      landed.push(e.now())
      if (how.unmounts) return void link(page, [under])
      sheet.memoizedProps = { visible: false, animationType: how.animationType ?? 'slide' }
      goneAt = e.now() + 500
    }
    for (const id of ['field', 'row', 'field'])
      await run(e, { cmd: 'tap', selector: { id }, ms: 3000 })
    return [(landed[1] ?? 0) - (landed[0] ?? 0), (landed[2] ?? 0) - (landed[1] ?? 0)] as const
  }
  const quick = ACTION_QUIET_FRAMES * 16 + 100
  const [opened, closed] = await pick({ showAfter: 500 })
  assert.ok(opened >= 500 && opened < 500 + quick, `pressed ${opened} ms after it opened`)
  assert.ok(closed >= 500 && closed < 500 + quick, `pressed ${closed} ms after it closed`)
  // Nothing says it is in, or that it is gone: by time.
  const [unheard] = await pick({})
  assert.ok(unheard >= SHEET_SLIDE_MS && unheard < SHEET_SLIDE_MS + quick, `${unheard}`)
  const [, unmounted] = await pick({ showAfter: 500, unmounts: true })
  assert.ok(unmounted >= SHEET_GONE_MS && unmounted < SHEET_GONE_MS + quick, `${unmounted}`)
  for (const how of [
    { animationType: 'none', unmounts: true },
    { ios: false, unmounts: true },
  ])
    for (const ms of await pick(how)) assert.ok(ms < quick, `${ms} ms with ${JSON.stringify(how)}`)
})

test('a press that comes with a sheet the app opened by itself waits for it too, unless it was in already', async () => {
  let pressed = -1
  let shownAt: number | undefined
  const page = h('RCTView', {}, [0, 0, 400, 800])
  const e = env(page, { sheetShownAt: () => shownAt })
  await run(e, { cmd: 'tree' })
  const sheet = () =>
    link(page, [
      h(
        'RCTModalHostView',
        { visible: true, animationType: 'fade' },
        [0, 0, 400, 800],
        button('row', () => (pressed = e.now()), [0, 700, 400, 60]),
      ),
    ])
  sheet()
  await tap(e, { id: 'row' }, 3000)
  assert.ok(pressed >= SHEET_SLIDE_MS, `${pressed}`)
  // Another one, later, that came in between two commands.
  link(page, [])
  await run(e, { cmd: 'idle', ms: 3000 })
  sheet()
  await e.sleep(600)
  shownAt = e.now()
  await e.sleep(50)
  const asked = e.now()
  await tap(e, { id: 'row' }, 3000)
  assert.equal(pressed, asked)
})
