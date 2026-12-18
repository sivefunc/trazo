// The helper's link end to end on this computer: Trazo's server, the helper's own loop and commands
// over fake fibers, and a fake Maestro session for what the helper leaves to the device. What a run
// would not show: an action sent to the wrong side, a screen read from the app while a system view is
// on top, a flow that waits forever for a helper the build does not have.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Env, run } from '../../agent-react-native/src/agent.ts'
import { type Fiber, HOST_COMPONENT, HOST_TEXT } from '../../agent-react-native/src/fiber.ts'
import { serve } from '../../agent-react-native/src/link.ts'
import type { ResolvedStep } from '@trazo/format'
import type { ElementNode, Session } from '@trazo/provider-api'
import type { AgentNode } from '@trazo/agent-react-native/protocol'
import { AgentServer } from '../src/agent-server.ts'
import {
  AgentSession,
  mayMove,
  needsStillShots,
  SLIDE_MS,
  shapeOf,
  withAgent,
} from '../src/agent-session.ts'

type Box = [number, number, number, number]
const link = (f: Fiber, kids: Fiber[]) => {
  f.child = kids[0] ?? null
  kids.forEach((k, i) => {
    k.return = f
    k.sibling = kids[i + 1] ?? null
  })
  return f
}
const h = (type: string, props: Record<string, unknown>, box: Box, ...kids: Fiber[]) =>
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
    kids,
  )
const c = (props: Record<string, unknown>, ...kids: Fiber[]) =>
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
    kids,
  )
const t = (s: string): Fiber => ({
  tag: HOST_TEXT,
  type: null,
  memoizedProps: s,
  stateNode: null,
  child: null,
  sibling: null,
  return: null,
})

/** A fake app: its screen, its helper's loop against `url`, and a way to start its code again. */
function app(url: string, screen: () => Fiber, more: Partial<Env> = {}) {
  let stopped = false
  let boots = 0
  // A closed app's connections close with it.
  let connections = new AbortController()
  const env: Env = {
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
        [screen()],
      ),
    ],
    window: () => ({ width: 400, height: 800 }),
    measure: (s) => {
      const b = (s as { box?: Box } | null)?.box
      return b ? { x: b[0], y: b[1], width: b[2], height: b[3] } : undefined
    },
    focus: () => {},
    keyboard: () => undefined,
    requests: () => 0,
    timers: () => 0,
    frame: () => new Promise((r) => setTimeout(r, 1)),
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    ...more,
  }
  const start = () => {
    boots++
    const mine = boots
    void serve({
      url,
      hello: {
        boot: `boot-${mine}`,
        platform: 'ios',
        window: { width: 400, height: 800, scale: 3 },
      },
      fetch: (u, init) => fetch(u, { ...(init as RequestInit), signal: connections.signal }),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      stop: () => stopped || boots !== mine,
      handle: async (cmd) => {
        try {
          const value = await run(env, cmd)
          return value === undefined ? { id: cmd.id, ok: true } : { id: cmd.id, ok: true, value }
        } catch (e) {
          const native = (e as { native?: boolean }).native === true
          const unreached = (e as { unreached?: boolean }).unreached === true
          return {
            id: cmd.id,
            ok: false,
            error: (e as Error).message,
            ...(native ? { native } : {}),
            ...(unreached ? { unreached } : {}),
          }
        }
      },
    })
  }
  return {
    start: () => {
      stopped = false
      connections = new AbortController()
      start()
    },
    stop: () => {
      stopped = true
      connections.abort()
    },
  }
}

/** A fake Maestro session: it records what reaches it; `onRelaunch` starts the app's code again. */
function phone(onRelaunch: () => void) {
  const calls: string[] = []
  const s: Session = {
    profile: 'ios-x',
    async relaunch() {
      calls.push('relaunch')
      onRelaunch()
    },
    async step(step) {
      calls.push(`step ${JSON.stringify(step.do ?? [])}${step.open ? ` open ${step.open}` : ''}`)
      return { ok: true, ms: 1 }
    },
    async screenshot() {
      return new Uint8Array()
    },
    async tree(): Promise<ElementNode> {
      calls.push('tree')
      return { role: 'system', id: 'picker', children: [] }
    },
    async read() {
      return ''
    },
    replay: () => undefined,
    async stop() {
      calls.push('stop')
    },
  }
  return { s, calls }
}

const step = (over: Pick<ResolvedStep, 'do' | 'expect' | 'open'>): ResolvedStep => ({
  on: 'mobile',
  flow: 'f',
  index: 1,
  at: { file: 'f.flow.yaml', line: 1, col: 1 },
  ...over,
})

test('app actions go to the helper, native ones to Maestro; the screen after a native moment comes from Maestro', async () => {
  const server = await AgentServer.open(0)
  const url = `http://127.0.0.1:${server.port}`
  let pressed = 0
  let name = ''
  const screen = () =>
    h(
      'RCTView',
      {},
      [0, 0, 400, 800],
      c({ onPress: () => pressed++ }, h('RCTView', { testID: 'adjuntar' }, [0, 700, 100, 60])),
      h(
        'RCTSinglelineTextInputView',
        {
          testID: 'nombre',
          onChange: (e: { nativeEvent: { text: string } }) => (name = e.nativeEvent.text),
        },
        [0, 100, 400, 50],
      ),
      h('RCTText', { testID: 'titulo' }, [0, 0, 400, 40], t('Chat')),
      // Under a later view: covered, as a button below the fold is before React's layout hears of a scroll.
      c({ onPress: () => pressed++ }, h('RCTView', { testID: 'tapado' }, [0, 300, 100, 60])),
      h('RCTView', {}, [0, 300, 400, 100]),
      // A press the app's code throws on: it was pressed, so the device must not press it again.
      c(
        {
          onPress: () => {
            throw new Error('la app falló')
          },
        },
        h('RCTView', { testID: 'rompe' }, [0, 500, 100, 60]),
      ),
    )
  const a = app(url, screen)
  const p = phone(() => a.start())
  const logs: string[] = []
  const s = new AgentSession(p.s, server, { log: (l) => logs.push(l) })
  try {
    await s.relaunch()
    const r = await s.step(
      step({
        do: [
          { tap: { id: 'adjuntar' } },
          { type: { into: { id: 'nombre' }, text: 'Lucía' } },
          { upload: { into: { id: 'adjuntos-galeria' }, file: 'x.png' } },
        ],
      }),
      {},
    )
    assert.deepEqual(r.ok, true, r.error)
    assert.equal(pressed, 1)
    assert.equal(name, 'Lucía')
    // The field takes the focus from a finger (the device); the text goes in through the helper.
    assert.deepEqual(p.calls, [
      'relaunch',
      'step [{"tap":{"id":"nombre"}}]',
      'step [{"upload":{"into":{"id":"adjuntos-galeria"},"file":"x.png"}}]',
    ])
    // The upload left a picker on top: Maestro reads the screen.
    assert.equal((await s.tree()).id, 'picker')
    // The next app action brings the reads back to the app.
    const back = await s.step(
      step({
        do: [{ tap: 'Chat' }, { tap: { id: 'adjuntar' } }],
        expect: [{ visible: { id: 'titulo' } }],
      }),
      {},
    )
    assert.equal(back.ok, true, back.error)
    assert.equal(pressed, 2)
    const tree = await s.tree()
    assert.equal(tree.role, 'window')
    assert.equal(p.calls.filter((c) => c === 'tree').length, 1)
    // A system id goes to the device without asking the app.
    await s.step(
      step({ do: [{ tap: { id: 'com.android.permissioncontroller:id/permission_deny_button' } }] }),
      {},
    )
    assert.equal(
      p.calls.at(-1),
      'step [{"tap":{"id":"com.android.permissioncontroller:id/permission_deny_button"}}]',
    )
    // An element the app's tree never shows: the device looks for it too (a native header, an alert).
    await s.step(step({ do: [{ wait: { for: { id: 'nunca' }, timeout: 300 } }] }), {})
    assert.equal(p.calls.at(-1), 'step [{"wait":{"for":{"id":"nunca"},"timeout":300}}]')
    // After that native moment, the step's checks are Maestro's too.
    await s.step(step({ do: [], expect: [{ visible: { id: 'algo-del-sistema' } }] }), {})
    assert.equal(p.calls.at(-1), 'step []')
    // Right after the device moved the screen (a scroll), what the helper finds covered the device taps, soon.
    const t0 = Date.now()
    const scrolled = await s.step(step({ do: [{ scroll: 'down' }, { tap: { id: 'tapado' } }] }), {})
    assert.equal(scrolled.ok, true, scrolled.error)
    assert.equal(p.calls.at(-1), 'step [{"tap":{"id":"tapado"}}]')
    assert.ok(Date.now() - t0 < 3000, 'a short look')
    const broke = await s.step(step({ do: [{ scroll: 'down' }, { tap: { id: 'rompe' } }] }), {})
    assert.equal(broke.ok, false)
    assert.match(broke.error ?? '', /la app falló/)
    assert.equal(p.calls.at(-1), 'step [{"scroll":"down"}]', 'not pressed again by the device')
  } finally {
    a.stop()
    await s.stop()
  }
})

test('a new start of the app keeps the commands it was not handed yet', async () => {
  const server = await AgentServer.open(0)
  const url = `http://127.0.0.1:${server.port}`
  const hello = (boot: string) =>
    fetch(`${url}/agent/hello`, {
      method: 'POST',
      body: JSON.stringify({ boot, platform: 'ios', window: { width: 1, height: 1, scale: 1 } }),
    })
  try {
    await hello('old')
    const answer = server.send({ cmd: 'ping' }, 5000)
    answer.catch(() => {}) // a failed assertion below must not leave it unhandled
    // The app starts again before it asked for the command: the new start gets it.
    await hello('new')
    const next = await fetch(`${url}/agent/next?boot=new`)
    const c = (await next.json()) as { id: number; cmd: string }
    assert.equal(c.cmd, 'ping')
    await fetch(`${url}/agent/result?boot=new`, {
      method: 'POST',
      body: JSON.stringify({ id: c.id, ok: true, value: 'pong' }),
    })
    assert.equal(await answer, 'pong')
  } finally {
    await server.close()
  }
})

// Silent if wrong: two copies of the app (one left running by an earlier run) take the link from each other in
// turn, and each takeover fails the step under way.
test('a replaced start cannot take the link back, a later server takes it; nothing before a hello is heard', async () => {
  const server = await AgentServer.open(0)
  const url = `http://127.0.0.1:${server.port}`
  const hello = (boot: string, at = url) =>
    fetch(`${at}/agent/hello`, {
      method: 'POST',
      body: JSON.stringify({ boot, platform: 'ios', window: { width: 1, height: 1, scale: 1 } }),
    })
  let later: AgentServer | undefined
  try {
    // Before any hello: no ask for a command and no result is taken.
    assert.equal((await fetch(`${url}/agent/next`)).status, 409)
    const queued = server.send({ cmd: 'ping' }, 300)
    queued.catch(() => {})
    assert.equal((await fetch(`${url}/agent/next`)).status, 409)
    await assert.rejects(queued, /did not answer/)
    assert.equal((await hello('stale')).status, 200)
    assert.equal((await hello('current')).status, 200)
    // The stale copy asks again, or says hello again: it is told it was replaced, and the link stays.
    assert.equal((await fetch(`${url}/agent/next?boot=stale`)).status, 410)
    assert.equal((await hello('stale')).status, 410)
    assert.equal(server.boot, 'current')
    // A later run's server knows nothing of it: the same start is taken there.
    later = await AgentServer.open(0)
    assert.equal((await hello('stale', `http://127.0.0.1:${later.port}`)).status, 200)
  } finally {
    await server.close()
    await later?.close()
  }
})

test('a build without the helper: the flow goes through Maestro alone', async () => {
  const server = await AgentServer.open(0)
  const p = phone(() => {})
  const logs: string[] = []
  const s = new AgentSession(p.s, server, { log: (l) => logs.push(l) })
  // Shorter than the real wait: the helper never calls.
  const helloAfter = server.helloAfter.bind(server)
  server.helloAfter = (not, ms) => helloAfter(not, Math.min(ms, 200))
  let shots = 0
  p.s.screenshot = async () => new Uint8Array([++shots])
  try {
    await s.relaunch()
    await s.step(step({ do: [{ tap: 'Seguir' }] }), {})
    await s.tree()
    assert.deepEqual(p.calls, ['relaunch', 'step [{"tap":"Seguir"}]', 'tree'])
    assert.match(logs.join('\n'), /did not say hello/)
    // Maestro's capture as is: no waiting for two equal screenshots.
    await s.screenshot()
    assert.equal(shots, 1)
    // The next flows do not wait for a hello again; the log said it once.
    const t0 = Date.now()
    await s.relaunch()
    assert.ok(Date.now() - t0 < 150, 'no second wait')
    assert.equal(logs.filter((l) => /did not say hello/.test(l)).length, 1)
  } finally {
    await s.stop()
  }
})

test("a capture waits for two equal screenshots: what the native side animates is not in the helper's tree", async () => {
  const shots = [[1], [2], [3], [3]].map((b) => new Uint8Array(b))
  let taken = 0
  const p = phone(() => {})
  p.s.screenshot = async () => shots[Math.min(taken++, shots.length - 1)] as Uint8Array
  const server = await AgentServer.open(0)
  const s = new AgentSession(p.s, server, { log: () => {} })
  // As after a hello: the helper's screen reads say nothing about what the native side slides.
  ;(s as unknown as { live: boolean }).live = true
  try {
    assert.deepEqual([...(await s.screenshot())], [3])
    assert.equal(taken, 4)
  } finally {
    await s.stop()
  }
})

test('a link goes through the device and the helper sees it arrive; captures of the same screens take one shot', async () => {
  const server = await AgentServer.open(0)
  const url = `http://127.0.0.1:${server.port}`
  let route = 'bienvenida'
  const screen = () =>
    h(
      'RCTView',
      {},
      [0, 0, 400, 800],
      h(
        'RNSScreen',
        { activityState: 2, testID: route },
        [0, 0, 400, 800],
        h('RCTText', { testID: `${route}-titulo` }, [0, 0, 400, 40], t(route)),
      ),
    )
  const a = app(url, screen)
  const p = phone(() => a.start())
  const opened: string[] = []
  const logs: string[] = []
  const s = new AgentSession(p.s, server, {
    log: (l) => logs.push(l),
    scheme: 'example',
    openLink: async (u) => {
      opened.push(u)
      route = 'chat'
    },
  })
  let shots = 0
  p.s.screenshot = async () => {
    shots++
    return new Uint8Array([1])
  }
  try {
    await s.relaunch()
    // Still only once a helper read found the app idle.
    assert.equal(s.stillTree, false)
    await s.tree()
    assert.equal(s.stillTree, true)
    const r = await s.step(step({ open: '/trazo/entrar?token=x' }), {})
    assert.equal(r.ok, true, r.error)
    assert.deepEqual(opened, ['example://trazo/entrar?token=x'])
    assert.ok(!p.calls.some((c) => c.includes('open')), 'Maestro does not open the link')
    // A new screen: the capture waits for two equal shots.
    await s.tree()
    await s.screenshot()
    assert.equal(shots, 2)
    // The same screens again: one shot.
    await s.tree()
    await s.screenshot()
    assert.equal(shots, 3)
    assert.ok(logs.some((l) => /^agent tree \d+ ms/.test(l)))
    assert.ok(logs.some((l) => /^still 1 shot \d+ ms \(nothing the native side slides\)/.test(l)))
  } finally {
    a.stop()
    await s.stop()
  }
})

test('a link the helper never sees arrive: Maestro answers «Open in …?»', async () => {
  const server = await AgentServer.open(0)
  const url = `http://127.0.0.1:${server.port}`
  const a = app(url, () =>
    h('RCTView', {}, [0, 0, 400, 800], h('RCTText', { testID: 'x' }, [0, 0, 10, 10], t('x'))),
  )
  const p = phone(() => a.start())
  p.s.tree = async () => ({
    role: 'alert',
    bounds: [0, 0, 400, 800],
    children: [
      { role: 'text', text: 'Open in “Example”?', bounds: [0, 300, 400, 40], children: [] },
      { role: 'button', text: 'Open', bounds: [200, 400, 100, 40], children: [] },
    ],
  })
  const s = new AgentSession(p.s, server, {
    log: () => {},
    scheme: 'example',
    platform: 'ios',
    openLink: async () => {},
  })
  try {
    await s.relaunch()
    const r = await s.step(step({ open: '/chats' }), {})
    assert.equal(r.ok, true, r.error)
    assert.equal(p.calls.at(-1), 'step [{"tap":"Open"}]')
    // An «Abrir» of the app itself, with no question, is never tapped.
    p.s.tree = async () => ({
      role: 'x',
      bounds: [0, 0, 400, 800],
      children: [{ role: 'button', text: 'Abrir', bounds: [0, 0, 100, 40], children: [] }],
    })
    const calls = p.calls.length
    await s.step(step({ open: '/chats' }), {})
    assert.equal(p.calls.length, calls)
  } finally {
    a.stop()
    await s.stop()
  }
})

test("a reset in place is confirmed by the reloaded app's hello, with no relaunch", async () => {
  const server = await AgentServer.open(0)
  const url = `http://127.0.0.1:${server.port}`
  const a = app(url, () =>
    h('RCTView', {}, [0, 0, 400, 800], h('RCTText', { testID: 'x' }, [0, 0, 10, 10], t('x'))),
  )
  const p = phone(() => a.start())
  const outside: string[] = []
  const under = Object.assign(p.s, {
    launchedOutside: async () => {
      outside.push('launchedOutside')
    },
  })
  const wiped: string[] = []
  const logs: string[] = []
  const s = new AgentSession(under, server, {
    log: (l) => logs.push(l),
    scheme: 'example',
    resetLink: '/test/reset',
    keychainReset: async () => {
      wiped.push('keychain')
    },
    openLink: async (u) => {
      if (u === 'example://test/reset') a.start() // the app's code starts again
    },
  })
  try {
    await s.relaunch()
    await s.relaunch({ reset: true })
    assert.deepEqual(p.calls, ['relaunch'], 'only the first start relaunches')
    assert.deepEqual(outside, ['launchedOutside'])
    assert.deepEqual(wiped, ['keychain'])
    assert.ok(logs.some((l) => /^reset in place through the helper in \d+ ms$/.test(l)))
  } finally {
    a.stop()
    await s.stop()
  }
})

test('a reset when the app is not running (its helper does not answer) relaunches instead', async () => {
  const server = await AgentServer.open(0)
  const url = `http://127.0.0.1:${server.port}`
  const a = app(url, () =>
    h('RCTView', {}, [0, 0, 400, 800], h('RCTText', { testID: 'x' }, [0, 0, 10, 10], t('x'))),
  )
  const p = phone(() => a.start())
  const given: unknown[] = []
  const relaunch = p.s.relaunch.bind(p.s)
  p.s.relaunch = async (start) => {
    given.push(start ?? null)
    return relaunch(start)
  }
  const opened: string[] = []
  const logs: string[] = []
  const under = Object.assign(p.s, { launchedOutside: async () => {} })
  const s = new AgentSession(under, server, {
    log: (l) => logs.push(l),
    scheme: 'example',
    resetLink: '/test/reset',
    openLink: async (u) => {
      opened.push(u)
    },
  })
  try {
    await s.relaunch()
    a.stop() // the app closed by a flow (a notification with the app closed)
    await s.relaunch({ reset: true })
    assert.deepEqual(opened, [], 'no reset link to a closed app')
    assert.deepEqual(given, [null, { reset: false }])
    assert.ok(logs.some((l) => l.includes('the app is not running')))
  } finally {
    a.stop()
    await s.stop()
  }
})

test('two shots only where the native side slides: a push or pop in a stack, a modal, the keyboard; not a tab switch', () => {
  const node = (role: string, key: string | undefined, children: AgentNode[] = []): AgentNode => ({
    role,
    ...(key ? { key } : {}),
    bounds: [0, 0, 400, 800],
    children,
  })
  const tabs = (tab: string, top: string, extra: AgentNode[] = []) =>
    node('window', undefined, [node('RNSScreenStack', tab, [node('RNSScreen', top)]), ...extra])
  const chats = shapeOf(tabs('chats', 'lista'))
  assert.equal(mayMove(chats, shapeOf(tabs('chats', 'lista'))), false, 'the same')
  assert.equal(mayMove(chats, shapeOf(tabs('chats', 'chat-3'))), true, 'a push in the same stack')
  assert.equal(mayMove(chats, shapeOf(tabs('tareas', 'inicio'))), false, 'another tab')
  assert.equal(
    mayMove(chats, shapeOf(tabs('chats', 'lista', [node('RCTModalHostView', 'hoja')]))),
    true,
    'a sheet',
  )
  assert.equal(
    mayMove(chats, shapeOf(tabs('chats', 'lista'), [0, 500, 400, 300])),
    true,
    'the keyboard',
  )
  assert.equal(mayMove(undefined, chats), true, 'nothing captured yet')
  // A push or a sheet still for longer than a slide: one shot. The keyboard, or no time known: two.
  const pushed = shapeOf(tabs('chats', 'chat-3'))
  assert.equal(needsStillShots(chats, pushed, SLIDE_MS), false, 'a push, still past a slide')
  assert.equal(needsStillShots(chats, pushed, SLIDE_MS - 1), true, 'a push, maybe still sliding')
  assert.equal(needsStillShots(chats, pushed, undefined), true, 'a push, still for no known time')
  const sheet = shapeOf(tabs('chats', 'lista', [node('RCTModalHostView', 'hoja')]))
  assert.equal(needsStillShots(chats, sheet, 5000), false, 'a sheet, still past a slide')
  const typing = shapeOf(tabs('chats', 'lista'), [0, 500, 400, 300])
  assert.equal(needsStillShots(chats, typing, 5000), true, 'the keyboard')
  assert.equal(needsStillShots(undefined, chats, 5000), true, 'nothing captured yet')
  assert.equal(needsStillShots(chats, chats, undefined), false, 'the same')
  // A photo that came on the same screen may still be decoding: two shots, however still the tree is.
  const photo = shapeOf(tabs('chats', 'lista', [node('ViewManagerAdapter_ExpoImage', undefined)]))
  assert.equal(needsStillShots(chats, photo, 5000), true, 'a new image')
  assert.equal(needsStillShots(photo, photo, undefined), false, 'the same image')
  // The same place and id, another picture: it may be decoding too. Marked by the helper, whatever its role.
  const pic = (src: string) => ({ ...node('image', undefined), image: src })
  const one = shapeOf(tabs('chats', 'lista', [pic('file:///a.jpg')]))
  const two = shapeOf(tabs('chats', 'lista', [pic('file:///b.jpg')]))
  assert.equal(needsStillShots(one, two, 5000), true, 'another source')
  assert.equal(needsStillShots(one, one, 5000), false, 'the same source')
})

// Silent if wrong: an expectation passes on a value Maestro would refuse, quotes a screen that is kept nowhere,
// or reads the app behind a system view.
test('expectations: text compared as Maestro does, quoted only when captured; an alert or a picker leaves them to Maestro', async () => {
  const server = await AgentServer.open(0)
  const url = `http://127.0.0.1:${server.port}`
  let alerts = 0
  const screen = () =>
    h(
      'RCTView',
      {},
      [0, 0, 400, 800],
      h('RCTText', { testID: 'estado' }, [0, 0, 400, 40], t('LISTO')),
      c({ onPress: () => {} }, h('RCTView', { testID: 'seguir' }, [0, 700, 100, 60])),
    )
  const a = app(url, screen, { alerts: () => alerts })
  const p = phone(() => a.start())
  p.s.step = async (st) => {
    p.calls.push(`step ${JSON.stringify(st.do ?? [])} ${JSON.stringify(st.expect ?? [])}`)
    const notify = (st.do ?? []).some((d) => typeof d === 'object' && 'tapNotification' in d)
    return notify ? { ok: true, ms: 1, caveat: 'banner tapped by its place' } : { ok: true, ms: 1 }
  }
  const s = new AgentSession(p.s, server, { log: () => {} })
  const expect = (e: NonNullable<ResolvedStep['expect']>, more: Partial<ResolvedStep> = {}) =>
    s.step({ ...step({ do: [], expect: e }), ...more }, {})
  try {
    await s.relaunch()
    const equals = { text: { of: { id: 'estado' }, equals: 'listo' }, timeout: 200 }
    const kept = await expect([equals])
    assert.equal(kept.error, '{"id":"estado"} says "LISTO", not "listo".')
    const hidden = await expect([equals], { capture: false })
    assert.equal(hidden.ok, false)
    assert.doesNotMatch(hidden.error ?? '', /LISTO/)
    assert.equal((await expect([{ text: { of: { id: 'estado' }, equals: 'LISTO' } }])).ok, true)
    // A native alert is up: the helper says so and Maestro checks.
    alerts = 1
    const before = p.calls.length
    assert.equal((await expect([{ visible: 'Borrar' }])).ok, true)
    assert.deepEqual(p.calls.slice(before), ['step [] [{"visible":"Borrar"}]'])
    alerts = 0
    // A picker left in front by Maestro is still in front after a wait for a time: Maestro reads.
    await s.step(
      step({ do: [{ upload: { into: { id: 'x' }, file: 'x.png' } }, { wait: { ms: 10 } }] }),
      {},
    )
    assert.equal((await s.tree()).id, 'picker')
    // A caveat of an action Maestro did is said with a failure after it.
    p.s.step = async (st) => {
      const notify = (st.do ?? []).some((d) => typeof d === 'object' && 'tapNotification' in d)
      return notify
        ? { ok: true, ms: 1, caveat: 'banner tapped by its place' }
        : { ok: false, ms: 1, error: 'not there' }
    }
    const r = await s.step(
      step({ do: [{ tapNotification: 'Hola' }], expect: [{ visible: 'nunca' }] }),
      {},
    )
    assert.equal(r.ok, false)
    assert.equal(r.caveat, 'banner tapped by its place')
  } finally {
    a.stop()
    await s.stop()
  }
})

test('the helper port taken or adb reverse failing: the target goes through Maestro alone, and the port is free', async () => {
  const taken = await AgentServer.open(0)
  const logs: string[] = []
  const p = phone(() => {})
  try {
    const opts = {
      platform: 'android' as const,
      device: 'EMU-1',
      appId: 'dev.example',
      log: (l: string) => logs.push(l),
      exec: async () => '',
      port: taken.port,
    }
    assert.equal(await withAgent(p.s, opts), p.s)
    assert.match(logs.join('\n'), /is taken .*Maestro alone/)
    const free = await AgentServer.open(0)
    const port = free.port
    await free.close()
    // `adb reverse` failing: Maestro drives, as before the helper was the default.
    assert.equal(
      await withAgent(p.s, {
        ...opts,
        port,
        exec: async () => {
          throw new Error('adb: no devices')
        },
      }),
      p.s,
    )
    assert.match(logs.join('\n'), /adb reverse .*failed \(adb: no devices\).*Maestro alone/)
    // Nothing holds the port after the failed start.
    const again = await AgentServer.open(port)
    await again.close()
  } finally {
    await taken.close()
  }
})

test('typing: a field that shows up while it is looked for gets the device tap; one that never shows goes to the device', async () => {
  const server = await AgentServer.open(0)
  const url = `http://127.0.0.1:${server.port}`
  let shown = false
  let late = false
  let typed = ''
  let typedLate = ''
  const field = (id: string, at: number, heard: (text: string) => void) =>
    h(
      'RCTSinglelineTextInputView',
      { testID: id, onChange: (e: { nativeEvent: { text: string } }) => heard(e.nativeEvent.text) },
      [0, at, 400, 50],
    )
  const screen = () =>
    h(
      'RCTView',
      {},
      [0, 0, 400, 800],
      ...(shown ? [field('tarde', 100, (t) => (typed = t))] : []),
      ...(late ? [field('nunca', 200, (t) => (typedLate = t))] : []),
    )
  const a = app(url, screen)
  const p = phone(() => a.start())
  const s = new AgentSession(p.s, server, { log: () => {} })
  try {
    await s.relaunch()
    setTimeout(() => (shown = true), 300)
    const r = await s.step(step({ do: [{ type: { into: { id: 'tarde' }, text: 'hola' } }] }), {})
    assert.equal(r.ok, true, r.error)
    assert.deepEqual(p.calls.slice(1), ['step [{"tap":{"id":"tarde"}}]'])
    assert.equal(typed, 'hola')
    // Right after a native moment (an upload), a field that does not show within the look (it comes 1.5 s later):
    // the device types it, and no second look by the helper types it from code.
    setTimeout(() => (late = true), 1500)
    const before = p.calls.length
    await s.step(
      step({
        do: [
          { upload: { into: { id: 'x' }, file: 'x.png' } },
          { type: { into: { id: 'nunca' }, text: 'x' } },
        ],
      }),
      {},
    )
    assert.deepEqual(p.calls.slice(before), [
      'step [{"upload":{"into":{"id":"x"},"file":"x.png"}}]',
      'step [{"type":{"into":{"id":"nunca"},"text":"x"}}]',
    ])
    await new Promise((r) => setTimeout(r, 1000))
    assert.equal(typedLate, '', 'the helper typed nothing into it')
  } finally {
    a.stop()
    await s.stop()
  }
})

test('a capture: false step takes no screenshot for the still wait before the device acts', async () => {
  const server = await AgentServer.open(0)
  const url = `http://127.0.0.1:${server.port}`
  const screen = () =>
    h(
      'RCTView',
      {},
      [0, 0, 400, 800],
      c({ onPress: () => {} }, h('RCTView', { testID: 'seguir' }, [0, 0, 400, 60])),
    )
  const a = app(url, screen)
  const p = phone(() => a.start())
  let shots = 0
  p.s.screenshot = async () => {
    shots++
    return new Uint8Array([1])
  }
  const s = new AgentSession(p.s, server, { log: () => {} })
  try {
    await s.relaunch()
    const r = await s.step(
      { ...step({ do: [{ tap: { id: 'seguir' } }, { scroll: 'down' }] }), capture: false },
      {},
    )
    assert.equal(r.ok, true, r.error)
    assert.equal(shots, 0)
    await s.step(step({ do: [{ tap: { id: 'seguir' } }, { scroll: 'down' }] }), {})
    assert.ok(shots >= 2, 'a captured step does wait for a still screen')
  } finally {
    a.stop()
    await s.stop()
  }
})
