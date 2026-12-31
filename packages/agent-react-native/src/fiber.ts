// The screen as the app's own code sees it: React's committed tree (its fibers), read through the
// hook React gives developer tools. Pure functions over fiber-shaped objects, so they run in tests
// without a phone. The tree keeps only native views (host components) and what they show.

import type { AgentNode, AgentSelector } from './protocol.ts'

/** The fields of a React fiber this file reads. */
export interface Fiber {
  tag: number
  type: unknown
  memoizedProps: unknown
  stateNode: unknown
  child: Fiber | null
  sibling: Fiber | null
  return: Fiber | null
}

/** React's fiber tags this file needs (react-reconciler `ReactWorkTags`). */
export const HOST_COMPONENT = 5
export const HOST_TEXT = 6
export const OFFSCREEN = 22

export type Rect = { x: number; y: number; width: number; height: number }

/** A React Native `Modal` that slides or fades: its native view, and whether it is on its way out (iOS keeps it until dismissed). */
export interface Sheet {
  host: unknown
  closing: boolean
}

/** An element of the tree with what the helper needs to act on it: its fiber and parent. */
export interface Item {
  node: AgentNode
  fiber: Fiber
  parent: Item | undefined
  kids: Item[]
  pointerEvents: string | undefined
  zIndex: number
  /** `overflow: hidden` or `scroll`, or a scroll view: nothing of it or its children is seen or touched outside its box. */
  clips?: boolean
  /** On the root: the animated modals mounted, also those closing, which the tree leaves out. */
  sheets?: Sheet[]
}

type Props = Record<string, unknown>
const propsOf = (f: Fiber): Props =>
  typeof f.memoizedProps === 'object' && f.memoizedProps !== null ? (f.memoizedProps as Props) : {}

/** A style prop flattened: arrays nested at will, falsy entries skipped. */
export function flatStyle(style: unknown): Props {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatStyle))
  return typeof style === 'object' && style !== null ? (style as Props) : {}
}

/**
 * Whether a view and all it holds are out of sight, as the system's accessibility tree leaves them
 * out: `display: none`, fully transparent, hidden from accessibility, or a screen of a native stack
 * or tab bar that is not the active one (react-native-screens `activityState` 0).
 */
export function hidden(type: unknown, props: Props): boolean {
  const style = flatStyle(props.style)
  if (style.display === 'none' || style.opacity === 0) return true
  if (props.accessibilityElementsHidden === true || props['aria-hidden'] === true) return true
  if (props.importantForAccessibility === 'no-hide-descendants') return true
  // A Modal stays mounted with `visible: false` until it is dismissed: closed, it covers nothing.
  if (typeof type === 'string' && /ModalHostView/.test(type) && props.visible === false) return true
  return isScreen(type) && props.activityState === 0
}

/** A screen of react-native-screens (`RNSModalScreen`: an iOS modal of a native stack). */
const isScreen = (type: unknown) => type === 'RNSScreen' || type === 'RNSModalScreen'

/** A screen presented over the one before without hiding it. */
const TRANSPARENT = new Set(['transparentModal', 'containedTransparentModal'])

/**
 * The screens of a native stack a person sees: the top one, and those under it while the one above is a
 * transparent modal. The others stay mounted at full size (a native stack does not lower their `activityState`)
 * but are off the screen as the system's accessibility tree has it.
 */
function seenScreens(stack: Item): void {
  const screens = stack.kids.filter((k) => isScreen(k.fiber.type))
  const drop = new Set<Item>()
  let under = false // a screen above hides this one
  for (let i = screens.length - 1; i >= 0; i--) {
    const s = screens[i] as Item
    if (under) drop.add(s)
    else under = !TRANSPARENT.has(String(propsOf(s.fiber).stackPresentation))
  }
  if (drop.size === 0) return
  stack.kids = stack.kids.filter((k) => !drop.has(k))
  stack.node.children = stack.kids.map((k) => k.node)
}

const isText = (type: unknown) =>
  typeof type === 'string' && /Text/.test(type) && !/TextInput/.test(type)
export const isInput = (type: unknown) => typeof type === 'string' && /TextInput/.test(type)

/** Every string a fiber's subtree shows, in order. */
function textsOf(f: Fiber | null, out: string[]): string[] {
  for (let c = f; c; c = c.sibling) {
    if (c.tag === HOST_TEXT && typeof c.memoizedProps === 'string') out.push(c.memoizedProps)
    else if (typeof c.memoizedProps === 'string' || typeof c.memoizedProps === 'number')
      out.push(String(c.memoizedProps))
    textsOf(c.child, out)
  }
  return out
}

/** What an image shows, from its `source` prop (a `{ uri }`, a list of them, or an asset number): a short hash of it. */
function sourceOf(source: unknown): string {
  const one = (s: unknown): string =>
    typeof s === 'number'
      ? `#${s}`
      : typeof s === 'object' && s !== null && typeof (s as { uri?: unknown }).uri === 'string'
        ? (s as { uri: string }).uri
        : ''
  const all = Array.isArray(source) ? source.map(one).join(' ') : one(source)
  return all === '' ? '' : hash(all)
}

/** FNV-1a of the whole string, in base 36: two sources that differ anywhere differ here. */
function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(36)
}

const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined)

/**
 * The tree under a root fiber. `measure` gives a host view's box on the screen (undefined: unknown,
 * left at zero size). The root item stands for the window.
 */
export function build(
  root: Fiber,
  window: { width: number; height: number },
  measure: (stateNode: unknown) => Rect | undefined,
): Item {
  const top: Item = {
    node: { role: 'window', bounds: [0, 0, window.width, window.height], children: [] },
    fiber: root,
    parent: undefined,
    kids: [],
    pointerEvents: undefined,
    zIndex: 0,
  }
  const sheets: Sheet[] = []
  const walk = (first: Fiber | null, parent: Item) => {
    for (let f = first; f; f = f.sibling) {
      const props = propsOf(f)
      if (f.tag === OFFSCREEN && props.mode === 'hidden') continue
      if (f.tag !== HOST_COMPONENT) {
        walk(f.child, parent)
        continue
      }
      if (
        typeof f.type === 'string' &&
        /ModalHostView/.test(f.type) &&
        (props.animationType === 'slide' || props.animationType === 'fade')
      )
        sheets.push({ host: f.stateNode, closing: props.visible === false })
      if (hidden(f.type, props)) continue
      const r = measure(f.stateNode)
      const role =
        str(props.accessibilityRole) ??
        str(props.role) ??
        (typeof f.type === 'string' ? f.type : 'view')
      const node: AgentNode = {
        role,
        bounds: r ? [r.x, r.y, r.width, r.height] : [0, 0, 0, 0],
        children: [],
      }
      if (isInput(f.type)) node.input = true
      if (typeof f.type === 'string' && /Image/.test(f.type)) node.image = sourceOf(props.source)
      const id = str(props.testID)
      if (id) node.id = id
      // A screen's route key (react-native-screens): two screens in the same place are told apart.
      if (typeof f.type === 'string' && /Screen|Modal/.test(f.type)) {
        for (let up: Fiber | null = f; up; up = up.return) {
          const k = (up as Fiber & { key?: unknown }).key
          if (typeof k === 'string' && k !== '') {
            node.key = k
            break
          }
        }
      }
      const label = str(props.accessibilityLabel) ?? str(props['aria-label'])
      const shown = isText(f.type)
        ? textsOf(f.child, []).join('')
        : isInput(f.type)
          ? (str(props.text) ?? str(props.value) ?? str(props.defaultValue) ?? '')
          : ''
      const text = shown !== '' ? shown : label
      if (text !== undefined) node.text = text
      const style = flatStyle(props.style)
      const item: Item = {
        node,
        fiber: f,
        parent,
        kids: [],
        pointerEvents: str(props.pointerEvents) ?? str(style.pointerEvents),
        zIndex: Number(style.zIndex ?? 0) || 0,
        // A scroll view clips what is scrolled out of it (iOS `clipsToBounds`, Android likewise).
        ...(style.overflow === 'hidden' ||
        style.overflow === 'scroll' ||
        (typeof f.type === 'string' && /ScrollView$/.test(f.type))
          ? { clips: true }
          : {}),
      }
      parent.kids.push(item)
      parent.node.children.push(node)
      // A text's words are its own; what it nests is part of it.
      if (!isText(f.type)) walk(f.child, item)
      if (f.type === 'RNSScreenStack') seenScreens(item)
    }
  }
  walk(root.child, top)
  if (sheets.length > 0) top.sheets = sheets
  return top
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

/** On the screen: some size, and some part inside the window. */
export function onScreen(item: Item, window: { width: number; height: number }): boolean {
  const [x, y, w, h] = item.node.bounds
  return w > 0 && h > 0 && x < window.width && y < window.height && x + w > 0 && y + h > 0
}

/**
 * Every item on the screen the selector names, depth first, by Trazo's rule: by id, then (for a bare
 * string or an id that names nothing) by its whole text, ignoring case and spacing. `contains`: the smallest
 * whose text holds the piece (a bubble's label repeats the message inside it). Several can match:
 * a screen still mounted under the top one, a label repeated in a list. The caller picks.
 */
export function findItems(
  root: Item,
  selector: AgentSelector,
  window: { width: number; height: number },
): Item[] {
  const all = (test: (i: Item) => boolean): Item[] => {
    const out: Item[] = []
    const go = (i: Item) => {
      if (i !== root && onScreen(i, window) && test(i)) out.push(i)
      for (const k of i.kids) go(k)
    }
    go(root)
    return out
  }
  const byText = (t: string) =>
    all((i) => i.node.text !== undefined && norm(i.node.text) === norm(t))
  if (typeof selector === 'string') return byText(selector)
  if ('contains' in selector) {
    const piece = norm(selector.contains)
    const held = all((i) => piece !== '' && norm(i.node.text ?? '').includes(piece))
    return held.filter((i) => !held.some((o) => o !== i && within(o, i)))
  }
  if ('id' in selector) {
    const byId = all((i) => i.node.id === selector.id)
    if (byId.length > 0 || selector.text === undefined) return byId
  }
  return selector.text === undefined ? [] : byText(selector.text)
}

/** The first of `findItems`. */
export function findItem(
  root: Item,
  selector: AgentSelector,
  window: { width: number; height: number },
): Item | undefined {
  return findItems(root, selector, window)[0]
}

const inside = ([x, y, w, h]: AgentNode['bounds'], px: number, py: number) =>
  px >= x && px < x + w && py >= y && py < y + h

/** A React Native `Modal`: the system draws it in a window of its own, over everything else. */
export const isModal = (i: Item) =>
  typeof i.fiber.type === 'string' && /ModalHostView/.test(i.fiber.type)

/**
 * The item a finger at (px, py) lands on: open modals first (each in a window above the app that takes
 * every touch on it, even where it is transparent; the last opened on top), then the last drawn that holds the point, children over their parent, later siblings
 * (and higher `zIndex`) over earlier ones, with `pointerEvents` as React Native reads it (`none`:
 * neither it nor its children; `box-none`: only its children; `box-only`: only it), and no child outside a
 * parent with `overflow: hidden`.
 */
export function hitTest(item: Item, px: number, py: number): Item | undefined {
  const modals: Item[] = []
  const collect = (i: Item) => {
    for (const k of i.kids) {
      if (isModal(k)) modals.push(k)
      collect(k)
    }
  }
  collect(item)
  for (let i = modals.length - 1; i >= 0; i--) {
    const hit = hitIn(modals[i] as Item, px, py, true)
    if (hit) return hit
  }
  return hitIn(item, px, py, false)
}

function hitIn(item: Item, px: number, py: number, inModal: boolean): Item | undefined {
  if (item.pointerEvents === 'none') return undefined
  // Clipped: outside its box nothing of it is drawn, its children included.
  if (item.clips && !inside(item.node.bounds, px, py)) return undefined
  if (item.pointerEvents !== 'box-only') {
    const kids = item.kids
      .map((k, i) => ({ k, i }))
      .sort((a, b) => a.k.zIndex - b.k.zIndex || a.i - b.i)
    for (let i = kids.length - 1; i >= 0; i--) {
      const k = kids[i]?.k as Item
      // A modal was looked at on its own, above the app.
      if (!inModal && isModal(k)) continue
      const hit = hitIn(k, px, py, inModal)
      if (hit) return hit
    }
  }
  if (
    item.pointerEvents !== 'box-none' &&
    item.parent !== undefined &&
    inside(item.node.bounds, px, py)
  )
    return item
  return undefined
}

/** Whether the point is inside every box that clips the item (its scroll views, `overflow: hidden` parents). */
export function unclippedAt(item: Item, px: number, py: number): boolean {
  for (let p = item.parent; p; p = p.parent) {
    if (p.clips && !inside(p.node.bounds, px, py)) return false
    // A modal is a window of its own: what holds it in React's tree does not clip it.
    if (isModal(p)) return true
  }
  return true
}

/** Whether `inner` is `outer` or lies inside it. */
export function within(inner: Item, outer: Item): boolean {
  for (let i: Item | undefined = inner; i; i = i.parent) if (i === outer) return true
  return false
}

/** A short name of an item for messages: its id, else its text, else its role. */
export function describe(item: Item): string {
  const { id, text, role } = item.node
  return id ? `#${id}` : text ? `"${text.slice(0, 40)}"` : role
}

/**
 * The press handlers a touch at this item reaches: the nearest fiber up from it with an `onPress`,
 * as React Native's responder bubbles up. Undefined when there is none (a gesture handler, a native
 * control): Trazo then taps through the device.
 */
export function pressHandlerOf(item: Item): Props | undefined {
  for (let f: Fiber | null = item.fiber; f; f = f.return) {
    const p = propsOf(f)
    if (typeof p.onPress === 'function') return p
  }
  return undefined
}

/** The props of the text field at this item, with its `onChangeText` or `onChange`: the nearest fiber up with one. */
export function inputPropsOf(item: Item): Props | undefined {
  if (!isInput(item.fiber.type)) return undefined
  for (let f: Fiber | null = item.fiber; f; f = f.return) {
    const p = propsOf(f)
    if (typeof p.onChangeText === 'function' || typeof p.onChange === 'function') return p
  }
  return undefined
}

/** Whether a press on these props does nothing: `disabled`, or marked disabled for accessibility. */
export function disabled(p: Props): boolean {
  const state = p.accessibilityState
  return (
    p.disabled === true ||
    p['aria-disabled'] === true ||
    (typeof state === 'object' && state !== null && (state as Props).disabled === true)
  )
}

/** A digest of what the tree shows, to tell a screen that still moves from one that is still. */
export function digest(node: AgentNode): string {
  return `${node.role}|${node.key ?? ''}|${node.id ?? ''}|${node.text ?? ''}|${node.bounds.map((n) => Math.round(n)).join(',')}(${node.children.map(digest).join('')})`
}
