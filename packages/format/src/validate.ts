import { existsSync } from 'node:fs'
import { outsideFile, uploadPath } from './config.ts'
import { flowPositions, keyAt } from './parse.ts'
import { allPlatforms, ResolveError, resolve } from './resolve.ts'
import type {
  Action,
  ActionKind,
  Config,
  Diagnostic,
  Flow,
  LongPress,
  Platform,
  ProviderCaps,
  ResolvedStep,
  Selector,
  Step,
} from './types.ts'

/** The kind of an action, as providers list it in `info().actions`. */
export function actionKind(action: Action): ActionKind {
  if (action === 'back') return 'back'
  return Object.keys(action)[0] as ActionKind
}

/** What a `longPress` holds, and for how long in ms when the flow says. */
export function held(press: LongPress): { on: Selector; hold?: number } {
  return typeof press === 'object' && 'on' in press ? press : { on: press }
}

/** The selector kinds a selector needs: `{ id, text }` needs both, for its fallback. */
export function selectorKinds(selector: Selector): ('text' | 'id' | 'contains')[] {
  if (typeof selector === 'string') return ['text']
  if ('contains' in selector) return ['contains']
  const kinds: ('text' | 'id')[] = []
  if ('id' in selector) kinds.push('id')
  if (selector.text !== undefined) kinds.push('text')
  return kinds
}

/** Where in the step `${name}` is first used, as a key path; [] when it is not. */
function valuePath(step: Step, name: string): (string | number)[] {
  const needle = `\${${name}}`
  const walk = (v: unknown, path: (string | number)[]): (string | number)[] | undefined => {
    if (typeof v === 'string') return v.includes(needle) ? path : undefined
    if (Array.isArray(v)) {
      for (const [i, x] of v.entries()) {
        const p = walk(x, [...path, i])
        if (p) return p
      }
    } else if (v !== null && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) {
        const p = walk(x, [...path, k])
        if (p) return p
      }
    return undefined
  }
  for (const [key, v] of Object.entries(step)) {
    if (key === 'at' || key === 'flow' || key === 'index') continue
    const p = walk(v, [key])
    if (p) return p
  }
  return []
}

/** Every `${name}` in the step's values, in order, each once. */
export function valuesUsed(step: Step): string[] {
  const names = new Set<string>()
  const walk = (v: unknown): void => {
    if (typeof v === 'string')
      for (const m of v.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) names.add(m[1] as string)
    else if (Array.isArray(v)) for (const x of v) walk(x)
    else if (v !== null && typeof v === 'object') for (const x of Object.values(v)) walk(x)
  }
  for (const [key, v] of Object.entries(step))
    if (key !== 'at' && key !== 'flow' && key !== 'index') walk(v)
  return [...names]
}

const notOnBackend = [
  'do',
  'open',
  'expect',
  'landmarks',
  'mask',
  'localStorage',
  'route',
  'capture',
] as const
/** What reads the screen after a step, or keeps what it shows: none of it with `capture: false`. */
const readsScreen = ['screen', 'landmarks', 'mask', 'route', 'save'] as const
const backendOnly = ['call', 'run'] as const

/**
 * Checks the flows against the config and the providers' capabilities. Schema errors are the
 * parser's; duplicate names are `loadFlows`'s.
 */
export function validate(
  config: Config,
  flows: Map<string, Flow>,
  providers: Record<Platform, ProviderCaps>,
  /** Names of flow files that did not parse: their own errors are reported; naming them is not a second error. */
  broken: ReadonlySet<string> = new Set(),
): Diagnostic[] {
  const out: Diagnostic[] = []
  const add = (
    at: { file: string; line: number; col: number },
    severity: Diagnostic['severity'],
    code: string,
    message: string,
  ) => {
    if (
      out.some(
        (d) =>
          d.file === at.file && d.line === at.line && d.col === at.col && d.message === message,
      )
    )
      return
    out.push({ file: at.file, line: at.line, col: at.col, severity, code, message })
  }

  for (const flow of flows.values()) {
    const pos = flowPositions(flow)
    if (flow.from && broken.has(flow.from.flow)) {
      // reported on that flow
    } else if (flow.from && !flows.has(flow.from.flow)) {
      add(
        { file: flow.file, ...(pos.from ?? pos.name) },
        'error',
        'from-flow',
        `The flow \`${flow.from.flow}\` named in \`from:\` does not exist.`,
      )
    } else if (flow.from) {
      const { flow: fromFlow, screen } = flow.from
      // Each platform this flow has a step for must reach the screen there.
      const platforms = allPlatforms.filter((p) =>
        flow.steps.some((s) => s.only === undefined || s.only.includes(p)),
      )
      let missing: Platform[] | undefined = []
      for (const p of platforms) {
        try {
          if (!resolve(fromFlow, flows, p).some((s) => s.screen === screen)) missing.push(p)
        } catch {
          missing = undefined // the other flow's own problem, reported on that flow
          break
        }
      }
      if (missing?.length) {
        const where = missing.length === platforms.length ? '' : ` on ${missing.join(', ')}`
        add(
          { file: flow.file, ...(pos.from ?? pos.name) },
          'error',
          'from-screen',
          `The flow \`${fromFlow}\` never reaches the screen \`${screen}\`${where}.`,
        )
      }
    }
    for (const [i, env] of (flow.environments ?? []).entries()) {
      if (config.environments?.[env]) continue
      add(
        { file: flow.file, ...(pos.environments?.[i] ?? pos.name) },
        'error',
        'environment',
        config.environments
          ? `There is no environment named \`${env}\` in the config.`
          : `The config has no environments, so \`environments:\` names one that does not exist: \`${env}\`.`,
      )
    }
    // A flow pulled in by `from:` or `use:` runs on this flow's environments too, so its file
    // must list each one this flow lists beyond the default (the run refuses it otherwise).
    const extra = (flow.environments ?? []).filter((name) => {
      const env = config.environments?.[name]
      return env !== undefined && !(env.default && !env.protected)
    })
    if (extra.length) {
      const pulled: { name: string; at: { file: string; line: number; col: number } }[] = []
      if (flow.from)
        pulled.push({ name: flow.from.flow, at: { file: flow.file, ...(pos.from ?? pos.name) } })
      for (const step of flow.steps)
        if (step.use !== undefined) pulled.push({ name: step.use, at: keyAt(step.at, ['use']) })
      for (const p of pulled) {
        const other = flows.get(p.name)
        if (!other) continue
        const missing = extra.filter((name) => !other.environments?.includes(name))
        if (missing.length)
          add(
            p.at,
            'error',
            'environment-pulled',
            `The flow \`${p.name}\` runs inside this one on ${missing.map((m) => `\`${m}\``).join(', ')}, but its file does not list ${missing.length > 1 ? 'them' : 'it'} in \`environments:\`.`,
          )
      }
    }
    checkPermissions(flow, flows, config, add)
    checkFontScale(flow, flows, config, add)
    for (const step of flow.steps) checkStep(step, config, flows, providers, add, broken)
    // Checked on its own, a flow's `needs` count as saved: the flow that pulls it in saves them,
    // which the check of that flow covers (its resolved steps hold this one's).
    checkValues(flow, flows, add, [...givenValues(flow, config), ...(flow.needs ?? [])])
    checkNeeds(flow, flows, add)
    checkShortcut(flow, flows, add, broken)
  }
  return out
}

/**
 * `needs:`: a name the flow's steps never read, its own or those it pulls in, is a warning. A
 * shortcut may need only what its flow needs: a flow that uses that flow saves nothing else.
 */
function checkNeeds(flow: Flow, flows: Map<string, Flow>, add: Add): void {
  if (!flow.needs) return
  const pos = flowPositions(flow)
  const at = (i: number) => ({ file: flow.file, ...(pos.needs?.[i] ?? pos.name) })
  const used = new Set<string>()
  for (const p of allPlatforms) {
    try {
      for (const step of resolve(flow.name, flows, p)) for (const v of valuesUsed(step)) used.add(v)
    } catch {
      return // a missing flow, screen or a cycle: reported on its own line
    }
  }
  const real = flow.shortcut === undefined ? undefined : flows.get(flow.shortcut)
  for (const [i, name] of flow.needs.entries()) {
    if (!used.has(name))
      add(
        at(i),
        'warning',
        'needs-unused',
        `No step reads \`${name}\`, so the flow does not need it from the flow that pulls it in.`,
      )
    if (real && !real.needs?.includes(name))
      add(
        at(i),
        'error',
        'shortcut-needs',
        `This shortcut needs \`${name}\`, which \`${real.name}\` does not need: a flow that uses \`${real.name}\` does not have to save it.`,
      )
  }
}

/**
 * `permissions:` (spec 6.4): only the flow given to `trazo run` sets them, so on a flow another one
 * pulls in they are ignored there; and an iOS simulator cannot be given `notifications`.
 */
function checkPermissions(flow: Flow, flows: Map<string, Flow>, config: Config, add: Add): void {
  if (!flow.permissions) return
  const pos = flowPositions(flow)
  const at = { file: flow.file, ...(pos.permissions ?? pos.name) }
  // Only an app target gets them: a site's browser context and a backend never do. A flow that pulls
  // another in may reach an app through it, so only a flow with neither `from:` nor `use:` is told.
  const onApp = flow.steps.filter((s) => config.targets[s.on]?.kind === 'app')
  const pulls = flow.from !== undefined || flow.steps.some((s) => s.use !== undefined)
  if (onApp.length === 0 && !pulls) {
    add(
      at,
      'warning',
      'permissions-no-app',
      'No step of this flow is on an app target, and only an app gets `permissions:`: here they do nothing.',
    )
    return
  }
  const onIos = (pulls ? flow.steps : onApp).some(
    (s) => s.only === undefined || s.only.includes('ios'),
  )
  if (flow.permissions.notifications !== undefined && onIos)
    add(
      at,
      'warning',
      'permissions-notifications',
      'iOS simulators ignore `notifications`: Maestro cannot set it there, so the app gets what the simulator has.',
    )
  const pullers = [...flows.values()]
    .filter((f) => f.from?.flow === flow.name || f.steps.some((s) => s.use === flow.name))
    .map((f) => `\`${f.name}\``)
  if (pullers.length > 0)
    add(
      at,
      'warning',
      'permissions-pulled',
      `${pullers.join(', ')} pull${pullers.length === 1 ? 's' : ''} this flow in through \`from:\` or \`use:\`; there its \`permissions:\` are ignored: the permissions of the flow given to \`trazo run\` apply.`,
    )
}

/**
 * `fontScale:` (spec 6.4), as `permissions:`: only the flow given to `trazo run` sets it, and only
 * an app's phone run has a system text size.
 */
function checkFontScale(flow: Flow, flows: Map<string, Flow>, config: Config, add: Add): void {
  if (flow.fontScale === undefined) return
  const pos = flowPositions(flow)
  const at = { file: flow.file, ...(pos.fontScale ?? pos.name) }
  const pulls = flow.from !== undefined || flow.steps.some((s) => s.use !== undefined)
  if (!pulls && !flow.steps.some((s) => config.targets[s.on]?.kind === 'app'))
    add(
      at,
      'warning',
      'font-scale-no-app',
      "No step of this flow is on an app target, and only an app's phone gets `fontScale:`: here it does nothing.",
    )
  const pullers = [...flows.values()]
    .filter((f) => f.from?.flow === flow.name || f.steps.some((s) => s.use === flow.name))
    .map((f) => `\`${f.name}\``)
  if (pullers.length > 0)
    add(
      at,
      'warning',
      'font-scale-pulled',
      `${pullers.join(', ')} pull${pullers.length === 1 ? 's' : ''} this flow in through \`from:\` or \`use:\`; there its \`fontScale:\` is ignored: the text size of the flow given to \`trazo run\` applies.`,
    )
}

/** The flows a flow pulls in through `from:` and `use:`, and theirs, by name. */
function pulledIn(flow: Flow, flows: Map<string, Flow>): Set<string> {
  const seen = new Set<string>()
  const queue = [flow]
  for (let f = queue.shift(); f; f = queue.shift()) {
    const names = [
      ...(f.from ? [f.from.flow] : []),
      ...f.steps.flatMap((s) => (s.use === undefined ? [] : [s.use])),
    ]
    for (const name of names) {
      const next = flows.get(name)
      if (seen.has(name) || !next) continue
      seen.add(name)
      queue.push(next)
    }
  }
  return seen
}

/**
 * `shortcut: <flow>` (speed spec 3.2): the flow exists, has no other shortcut and is not one
 * itself; the shortcut does not pull it in; on each platform both have steps for, both end on
 * the same screen, and the shortcut saves every value the flow saves.
 */
function checkShortcut(
  flow: Flow,
  flows: Map<string, Flow>,
  add: Add,
  broken: ReadonlySet<string>,
): void {
  const name = flow.shortcut
  if (name === undefined) return
  const pos = flowPositions(flow)
  const at = { file: flow.file, ...(pos.shortcut ?? pos.name) }
  const real = flows.get(name)
  if (!real) {
    if (!broken.has(name))
      add(
        at,
        'error',
        'shortcut-flow',
        `The flow \`${name}\` named in \`shortcut:\` does not exist.`,
      )
    return
  }
  const others = [...flows.values()].filter((f) => f !== flow && f.shortcut === name)
  if (others.length > 0)
    add(
      at,
      'error',
      'shortcut-twice',
      `The flow \`${name}\` has another shortcut: ${others.map((f) => `\`${f.name}\``).join(', ')}; a flow has one.`,
    )
  if (real.shortcut !== undefined)
    add(
      at,
      'error',
      'shortcut-of-shortcut',
      `The flow \`${name}\` is itself a shortcut (for \`${real.shortcut}\`); a shortcut stands in for a flow that is not one.`,
    )
  if (name === flow.name || pulledIn(flow, flows).has(name)) {
    add(
      at,
      'error',
      'shortcut-pulls',
      `This shortcut pulls in \`${name}\`, the flow it stands in for, through \`from:\` or \`use:\`.`,
    )
    return
  }
  const end = (s: ResolvedStep | undefined) => (s ? `${s.on}/${s.screen ?? '(no screen)'}` : '')
  const ends = new Map<string, Platform[]>() // "<shortcut's end>|<flow's end>" -> platforms
  const unsaved = new Map<string, Platform[]>() // a value the flow saves -> platforms
  const both: Platform[] = [] // the platforms both have steps on
  for (const p of allPlatforms) {
    let mine: ResolvedStep[]
    let theirs: ResolvedStep[]
    try {
      mine = resolve(flow.name, flows, p)
      theirs = resolve(name, flows, p)
    } catch {
      return // a missing flow, screen or a cycle: reported on its own line
    }
    if (mine.length === 0 || theirs.length === 0) continue
    both.push(p)
    const pair = `${end(mine.at(-1))}|${end(theirs.at(-1))}`
    const [a, b] = pair.split('|')
    if (a !== b) ends.set(pair, [...(ends.get(pair) ?? []), p])
    const saves = new Set(mine.flatMap((s) => Object.keys(s.save ?? {})))
    for (const v of new Set(theirs.flatMap((s) => Object.keys(s.save ?? {}))))
      if (!saves.has(v)) unsaved.set(v, [...(unsaved.get(v) ?? []), p])
  }
  for (const [pair, ps] of ends) {
    const [a, b] = pair.split('|')
    add(
      at,
      'error',
      'shortcut-screen',
      `On ${ps.join(', ')}, this shortcut ends on \`${a}\` and \`${name}\` on \`${b}\`; it must end where \`${name}\` ends.`,
    )
  }
  for (const [v, ps] of unsaved)
    add(
      at,
      'error',
      'shortcut-value',
      `The flow \`${name}\` saves \`${v}\`${ps.length < both.length ? ` on ${ps.join(', ')}` : ''}, and this shortcut does not; the steps after a \`use: ${name}\` may read it.`,
    )
}

type Add = (
  at: { file: string; line: number; col: number },
  severity: Diagnostic['severity'],
  code: string,
  message: string,
) => void

function checkStep(
  step: Step,
  config: Config,
  flows: Map<string, Flow>,
  providers: Record<Platform, ProviderCaps>,
  add: Add,
  broken: ReadonlySet<string>,
): void {
  if (step.use !== undefined) {
    if (!flows.has(step.use) && !broken.has(step.use))
      add(
        keyAt(step.at, ['use']),
        'error',
        'use-flow',
        `The flow \`${step.use}\` named in \`use:\` does not exist.`,
      )
    return
  }
  const target = config.targets[step.on]
  if (!target) {
    add(
      keyAt(step.at, ['on']),
      'error',
      'target',
      `The target \`${step.on}\` is not in the config.`,
    )
    return
  }
  if (target.kind === 'backend') {
    for (const key of notOnBackend) {
      if (step[key] !== undefined)
        add(
          keyAt(step.at, [key]),
          'error',
          'backend-key',
          `\`${key}:\` does not work on \`${step.on}\`, a backend target.`,
        )
    }
    if (step.call === undefined && step.run === undefined) {
      add(
        step.at,
        'error',
        'backend-empty',
        `A step on \`${step.on}\`, a backend target, needs \`call:\` or \`run:\`.`,
      )
    } else if (step.call !== undefined && step.run !== undefined) {
      add(
        keyAt(step.at, ['run']),
        'error',
        'backend-both',
        `A step on \`${step.on}\` takes \`call:\` or \`run:\`, not both.`,
      )
    }
    if (step.call?.wait !== undefined && step.call.method !== 'GET')
      add(
        keyAt(step.at, ['call', 'wait']),
        'error',
        'call-wait-get',
        `\`wait\` asks again, so it only goes with GET: a ${step.call.method} that did its work and then answered an error would be sent twice.`,
      )
    for (const [name, src] of Object.entries(step.save ?? {})) {
      if ('textOf' in src)
        add(
          keyAt(step.at, ['save', name]),
          'error',
          'save-kind',
          `The value \`${name}\` reads \`textOf\`, which needs an app or a site; a backend step saves with \`json:\`.`,
        )
    }
    return
  }

  for (const key of backendOnly) {
    if (step[key] !== undefined)
      add(
        keyAt(step.at, [key]),
        'error',
        'backend-only',
        `\`${key}:\` works only on a backend target, and \`${step.on}\` is ${target.kind === 'app' ? 'an app' : 'a site'}.`,
      )
  }
  for (const [name, src] of Object.entries(step.save ?? {})) {
    if ('json' in src)
      add(
        keyAt(step.at, ['save', name]),
        'error',
        'save-kind',
        `The value \`${name}\` reads \`json:\`, which needs a backend step; an app or site step saves with \`textOf:\`.`,
      )
  }
  if (step.route !== undefined && target.kind !== 'app')
    add(
      keyAt(step.at, ['route']),
      'error',
      'route-kind',
      `\`route:\` is for app steps; a site's steps record their URL, and \`${step.on}\` is a site.`,
    )
  else if (step.route !== undefined && step.screen === undefined)
    add(
      keyAt(step.at, ['route']),
      'error',
      'route-screen',
      '`route:` says which route a screen is, so the step needs a `screen:` too.',
    )
  if (step.capture === false) {
    for (const key of readsScreen)
      if (step[key] !== undefined)
        add(
          keyAt(step.at, [key]),
          'error',
          'capture-key',
          `\`${key}:\` needs the screen after the step, and a step with \`capture: false\` never reads it; put it on the step after.`,
        )
    for (const [i, e] of (step.expect ?? []).entries())
      if ('status' in e || 'text' in e)
        add(
          keyAt(step.at, ['expect', i]),
          'error',
          'capture-key',
          `\`expect: ${'status' in e ? 'status' : 'text'}\` reads the screen into the step's result; a step with \`capture: false\` takes \`visible\` and \`notVisible\` only.`,
        )
  }
  if (
    target.kind === 'app' &&
    step.screen === undefined &&
    step.only === undefined &&
    step.capture !== false
  ) {
    add(
      step.at,
      'warning',
      'no-screen',
      'This app step names no `screen:`; add one, or `only:` if the step is for some platforms.',
    )
  }

  // Capabilities of the providers that would run this step.
  const platforms = step.only ?? allPlatforms
  const runOn: Platform[] =
    target.kind === 'site' ? (platforms.length > 0 ? ['web'] : []) : platforms
  const actions = new Set<string>((step.do ?? []).map(actionKind))
  if (step.open !== undefined) actions.add('open')
  if (step.localStorage !== undefined) actions.add('localStorage')
  const kinds = new Set(selectorsOf(step).flatMap(selectorKinds))
  for (const action of actions) {
    const missing = runOn.filter((p) => !providers[p].actions.includes(action))
    const index = (step.do ?? []).findIndex((a) => actionKind(a) === action)
    const path = index === -1 ? [action] : ['do', index]
    if (missing.length > 0)
      add(
        keyAt(step.at, path),
        'error',
        'action',
        unsupported(`\`${action}\``, missing, config, target.kind),
      )
  }
  for (const kind of kinds) {
    const missing = runOn.filter((p) => !providers[p].selectors.includes(kind))
    if (missing.length > 0)
      add(
        step.at,
        'error',
        'selector',
        unsupported(`${kind} selectors`, missing, config, target.kind),
      )
  }

  if (target.kind === 'app') {
    checkNotifications(step, target, runOn, add)
    checkLinks(step, target, runOn, add)
  }

  for (const [i, action] of (step.do ?? []).entries()) {
    if (typeof action !== 'object') continue
    const given =
      'upload' in action
        ? { kind: 'upload', file: action.upload.file }
        : 'drop' in action
          ? { kind: 'drop', file: action.drop.file }
          : undefined
    if (given === undefined) continue
    const { kind, file } = given
    // A value (`${name}`) is filled at run time: the step says then when the file is not there.
    if (file.includes('${')) continue
    const path = uploadPath(config.dir, file)
    if (existsSync(path)) continue
    // A file outside the repo may be made by a step before this one, so only a warning.
    if (outsideFile(file))
      add(
        keyAt(step.at, ['do', i, kind, 'file']),
        'warning',
        'upload-file-outside',
        `The file \`${file}\` to ${kind} is not there yet (${path}). A file kept outside the repo must be made before this step runs: by hand, or in a backend step before it (\`run:\`).`,
      )
    else
      add(
        keyAt(step.at, ['do', i, kind, 'file']),
        'error',
        'upload-file',
        `The file \`${file}\` to ${kind} does not exist next to the config.`,
      )
  }
}

/**
 * `link` on a phone opens the app through the target's `scheme`, as `open:` does. (The web opens the
 * path on the target's own address.)
 */
function checkLinks(
  step: Step,
  target: Config['targets'][string],
  runOn: Platform[],
  add: Add,
): void {
  if (target.scheme !== undefined || !runOn.some((p) => p !== 'web')) return
  for (const [i, a] of (step.do ?? []).entries())
    if (typeof a === 'object' && 'link' in a)
      add(
        keyAt(step.at, ['do', i]),
        'error',
        'link-scheme',
        `On a phone \`link\` opens the app through its \`scheme\`, and the target \`${target.name}\` has none; add it, or limit the step with \`only: [web]\`.`,
      )
}

/**
 * `notify` and `tapNotification` on the phones they run on. Android: `notify` opens the target's
 * `notificationLink` through its `scheme`. iOS: the banner shows for about 5 s and is not in the
 * tree Maestro reads, so the tap goes to its place right after the push: `tapNotification` right
 * after `notify`, in the same `do:`; and the payload goes to `xcrun simctl push`, which takes JSON.
 * (The web has neither action: the providers' capabilities say so.)
 */
function checkNotifications(
  step: Step,
  target: Config['targets'][string],
  runOn: Platform[],
  add: Add,
): void {
  const actions = step.do ?? []
  const ios = runOn.includes('ios')
  const is = (a: Action | undefined, kind: ActionKind) => a !== undefined && actionKind(a) === kind
  for (const [i, a] of actions.entries()) {
    if (typeof a !== 'object') continue
    if ('notify' in a) {
      if (runOn.includes('android')) {
        const missing = (['notificationLink', 'scheme'] as const).filter(
          (k) => target[k] === undefined,
        )
        if (missing.length > 0)
          add(
            keyAt(step.at, ['do', i]),
            'error',
            'notify-link',
            `On Android \`notify\` opens the app's \`notificationLink\` through its \`scheme\`, and the target \`${target.name}\` has no ${missing.map((k) => `\`${k}\``).join(' and ')}; add it, or limit the step with \`only: [ios]\`.`,
          )
      }
      if (ios && !is(actions[i + 1], 'tapNotification'))
        add(
          keyAt(step.at, ['do', i]),
          'error',
          'notify-tap',
          'On iOS a notification shows as a banner for about 5 s, and only a tap right after the push reaches it: put `tapNotification` right after this `notify`, in the same `do:`.',
        )
      const payload = a.notify.payload
      if (ios && !payload.includes('${') && !isJsonObject(payload))
        add(
          keyAt(step.at, ['do', i, 'notify', 'payload']),
          'error',
          'notify-payload',
          'On iOS the payload goes to `xcrun simctl push`, which takes a JSON object (the APNs body); this one is not.',
        )
    }
    if ('tapNotification' in a && ios && !is(actions[i - 1], 'notify'))
      add(
        keyAt(step.at, ['do', i]),
        'error',
        'notify-tap',
        'On iOS `tapNotification` taps the place of the banner of a notification just delivered, so it comes right after a `notify` in the same `do:`.',
      )
  }
}

/** Whether the text is a JSON object. */
export function isJsonObject(text: string): boolean {
  try {
    const v: unknown = JSON.parse(text)
    return v !== null && typeof v === 'object' && !Array.isArray(v)
  } catch {
    return false
  }
}

function unsupported(
  what: string,
  platforms: Platform[],
  config: Config,
  kind: 'app' | 'site',
): string {
  const byProvider = new Map<string, Platform[]>()
  for (const p of platforms)
    byProvider.set(config.providers[p], [...(byProvider.get(config.providers[p]) ?? []), p])
  const who = [...byProvider]
    .map(([name, ps]) => `the \`${name}\` provider (${ps.join(', ')})`)
    .join(' and ')
  return kind === 'site'
    ? `${what} is not supported by ${who}, which runs the sites.`
    : `${what} is not supported by ${who}; limit the step with \`only:\`.`
}

function selectorsOf(step: Step): Selector[] {
  const out: Selector[] = []
  for (const a of step.do ?? []) {
    if (a === 'back') continue
    if ('tap' in a) out.push(a.tap)
    else if ('click' in a) out.push(a.click)
    else if ('longPress' in a) out.push(held(a.longPress).on)
    else if ('swipe' in a && typeof a.swipe === 'object') out.push(a.swipe.on)
    else if ('type' in a) out.push(a.type.into)
    else if ('upload' in a) out.push(a.upload.into)
    else if ('drop' in a) out.push(a.drop.on)
    else if ('wait' in a && 'for' in a.wait) out.push(a.wait.for)
    else if ('scroll' in a && typeof a.scroll === 'object') out.push(a.scroll.to)
  }
  for (const e of step.expect ?? []) {
    if ('visible' in e) out.push(e.visible)
    else if ('notVisible' in e) out.push(e.notVisible)
    else if ('text' in e) out.push(e.text.of)
  }
  for (const src of Object.values(step.save ?? {})) if ('textOf' in src) out.push(src.textOf)
  out.push(...(step.landmarks ?? []))
  for (const m of step.mask ?? []) if (typeof m === 'string' || !('rect' in m)) out.push(m)
  return out
}

/**
 * The values every environment the flow may run on gives (the default, and those it lists): they
 * count as saved before its first step. None without environments.
 */
function givenValues(flow: Flow, config: Config): string[] {
  const envs = Object.values(config.environments ?? {}).filter(
    (e) => (e.default && !e.protected) || flow.environments?.includes(e.name),
  )
  if (envs.length === 0) return []
  return Object.keys(envs[0]?.values ?? {}).filter((name) => envs.every((e) => name in e.values))
}

/** `${name}` used before any earlier step saves it, in resolved order, per platform. */
function checkValues(flow: Flow, flows: Map<string, Flow>, add: Add, given: string[]): void {
  const seen = new Map<
    string,
    { at: Step['at']; name: string; ran: Set<Platform>; failed: Set<Platform> }
  >()
  for (const p of allPlatforms) {
    let steps: ReturnType<typeof resolve>
    try {
      steps = resolve(flow.name, flows, p)
    } catch (e) {
      if (e instanceof ResolveError && e.kind === 'cycle' && e.chain[0] === flow.name) {
        const pos = flowPositions(flow)
        const via =
          flow.from?.flow === e.chain[1]
            ? pos.from
            : flow.steps.find((s) => s.use === e.chain[1])?.at
        add({ file: flow.file, ...(via ?? pos.name) }, 'error', 'cycle', e.message)
      }
      return
    }
    const saved = new Set<string>(given)
    for (const step of steps) {
      for (const name of valuesUsed(step)) {
        const key = `${step.at.file}:${step.at.line}:${step.at.col}:${name}`
        const at = keyAt(step.at, valuePath(step, name))
        const entry = seen.get(key) ?? { at, name, ran: new Set(), failed: new Set() }
        seen.set(key, entry)
        entry.ran.add(p)
        if (!saved.has(name)) entry.failed.add(p)
      }
      for (const name of Object.keys(step.save ?? {})) saved.add(name)
    }
  }
  for (const { at, name, ran, failed } of seen.values()) {
    if (failed.size === 0) continue
    const where = failed.size < ran.size ? ` on ${[...failed].join(', ')}` : ''
    add(
      at,
      'error',
      'value-before-save',
      `The value \`${name}\` is used before any earlier step saves it${where}.`,
    )
  }
}
