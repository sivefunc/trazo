// The element tree diff of one screen (spec 6.6), written as plain sentences.

import type { ElementNode } from '@trazo/provider-api'
import type { Rect } from './regions.ts'

export type TreeChange =
  | { kind: 'text'; id?: string; role: string; from: string; to: string }
  | { kind: 'added' | 'removed'; id?: string; role: string; text?: string }
  | { kind: 'moved'; id?: string; role: string; text?: string; dx: number; dy: number } // tree units
  /** The same id with another role: a button that became plain text. `role` is the new one. */
  | { kind: 'role'; id?: string; role: string; from: string; text?: string }

/** A change with the bounds of the nodes it is about, for matching pixel regions to it. */
export interface PlacedChange {
  change: TreeChange
  a?: Rect // the node in A (removed, text, moved)
  b?: Rect // the node in B (added, text, moved)
  /**
   * For a node without bounds of its own (a web text run beside an element, inside the element
   * that holds both): its nearest ancestor's bounds in A and in B. Only for masks: a mask over
   * the ancestor hides the text too, so its change is not reported.
   */
  inA?: Rect
  inB?: Rect
}

export interface TreeDiff {
  changes: PlacedChange[]
  /** Matched nodes that moved with their neighbors (a scroll, or content pushed by an insert). */
  shifted: { a: Rect; b: Rect }[]
}

interface Flat {
  role: string
  text?: string
  id?: string
  bounds?: Rect
  within?: Rect // no bounds of its own: the nearest ancestor's
  order: number // reading order
}

const MOVE_MIN = 8 // tree units
const GENERIC = new Set(['group', 'text'])
const SAME_SHIFT = 2

const has = (s: string | undefined): s is string => s !== undefined && s.trim() !== ''
const squash = (s: string) => s.replace(/\s+/g, ' ').trim()
const norm = (s: string) => squash(s).toLowerCase()

// The phone's status bar is the system's, not the app's. The providers freeze it in the
// screenshot, but the tree still reads the live clock, signal and battery.
const SYSTEM_UI = 'com.android.systemui:' // Android: every status bar node has this id prefix
const STATUS_TEXT = /^\d{1,2}:\d{2}(\s?[AP]M)?$|signal|cellular|\bbars?\b|battery|wi-?fi/i // iOS: by text
const BAND = 0.08 // of the screen's height, from the top
// The Android keyboard is the system's too. A capture can hold its nodes while the screenshot
// shows it gone (taken as it closes), so they are left out of the tree diff: the keyboard's own
// nodes, and the whole window (a child of the root) that holds them, with its `android:id/content`
// and `parentPanel`. Its pixels are not masked: a keyboard really on screen still shows there.
const KEYBOARD = /^[\w.]*(inputmethod|honeyboard)[\w.]*:|^android:id\/(inputArea$|input_method_)/
// On iOS the keyboard sits inside the app's own window, so only its own nodes are left out.
const IOS_KEYBOARD = /^(inputView|dictation)$|^UIKeyboardLayout/

// iOS Live Text (VisionKit) analyses an image on screen when it gets to it, and lays its own
// layer over it: the text it read, a "Live Text" button, a note that a subject can be lifted.
// Only some of its nodes carry this id prefix, so the layer is the lowest node that holds all of
// them, when nothing in it has another id (`liveTextLayer`).
const VISION_KIT = 'com.apple.visionkit.'
const isVisionKit = (n: ElementNode) => n.id?.startsWith(VISION_KIT) === true

/**
 * The node that holds every VisionKit node of the tree and no id of anyone else, or undefined
 * when there is none or the lowest common holder has other ids in it (then only the VisionKit
 * nodes themselves are left out).
 */
function liveTextLayer(tree: ElementNode): ElementNode | undefined {
  const count = (n: ElementNode): number =>
    (isVisionKit(n) ? 1 : 0) + n.children.reduce((s, c) => s + count(c), 0)
  const total = count(tree)
  if (total === 0) return undefined
  let at = tree
  for (;;) {
    const next = at.children.find((c) => count(c) === total)
    if (!next) break
    at = next
  }
  const otherIds = (n: ElementNode): boolean =>
    (has(n.id) && !isVisionKit(n)) || n.children.some(otherIds)
  return otherIds(at) || at === tree ? undefined : at
}

/** The status bar rules are for phones: a site's header clock or "Battery" link is content. */
export const isPhone = (platform: string): boolean => platform === 'ios' || platform === 'android'

const isKeyboard = (n: ElementNode) =>
  n.id !== undefined && (KEYBOARD.test(n.id) || IOS_KEYBOARD.test(n.id))
// Only the Android keyboard has a window of its own to drop.
const holdsKeyboard = (n: ElementNode): boolean =>
  (n.id !== undefined && KEYBOARD.test(n.id)) || n.children.some(holdsKeyboard)
// The app's own ids are its testIDs, which have no `package:` prefix as system ids do. A window
// that holds one is the app's, keyboard or not: only the keyboard's own nodes leave it.
const holdsApp = (n: ElementNode): boolean =>
  (n.id !== undefined && !n.id.includes(':') && !isKeyboard(n)) || n.children.some(holdsApp)

function firstBounds(tree: ElementNode): NonNullable<ElementNode['bounds']> | undefined {
  if (tree.bounds) return tree.bounds
  for (const c of tree.children) {
    const b = firstBounds(c)
    if (b) return b
  }
  return undefined
}

function statusBand(tree: ElementNode): number {
  const root = firstBounds(tree)
  return root ? root[1] + root[3] * BAND : 0
}

function isSystemBar(n: ElementNode, band: number): boolean {
  if (n.id?.startsWith(SYSTEM_UI)) return true
  if (!n.bounds || !has(n.text)) return false
  return n.bounds[1] + n.bounds[3] <= band && STATUS_TEXT.test(n.text.trim())
}

/**
 * The row that holds the status bar: the screen's whole width, inside the band, with nothing in it
 * but status bar items. Its pixels are the system's too, between the items: the iOS simulator
 * draws the Dynamic Island there in some screenshots and not in others.
 */
function isStatusRow(n: ElementNode, band: number, screen: Rect): boolean {
  if (!n.bounds || n.children.length === 0) return false
  const [x, y, w, h] = n.bounds
  if (x !== screen[0] || w !== screen[2] || y + h > band) return false
  const barsOnly = (c: ElementNode): boolean =>
    isSystemBar(c, band) || (!has(c.text) && c.children.length > 0 && c.children.every(barsOnly))
  return !has(n.text) && n.children.every(barsOnly)
}

/** The status bar's rectangles, in tree units: masked in the pixel diff. None off a phone. */
export function systemBars(tree: ElementNode, phone: boolean): Rect[] {
  if (!phone) return []
  const band = statusBand(tree)
  const screen = firstBounds(tree)
  const out: Rect[] = []
  const walk = (n: ElementNode) => {
    if (isSystemBar(n, band) || (screen && isStatusRow(n, band, screen))) {
      if (n.bounds && n.bounds[2] > 0 && n.bounds[3] > 0) out.push(n.bounds)
      return
    }
    for (const c of n.children) walk(c)
  }
  walk(tree)
  return out
}

/**
 * Nodes with text or an id, in reading order (top to bottom, then left to right, by bounds). A
 * node without an id whose text repeats its nearest kept ancestor's text adds nothing and is left
 * out, so one changed label is one change. The keyboard is left out, and on a phone (`phone`) the
 * status bar and the Live Text layer too.
 */
export function flatten(tree: ElementNode, phone: boolean): Flat[] {
  const out: Omit<Flat, 'order'>[] = []
  const band = phone ? statusBand(tree) : 0
  const liveText = phone ? liveTextLayer(tree) : undefined
  const walk = (n: ElementNode, parentText: string | undefined, box: Rect | undefined) => {
    if ((phone && isSystemBar(n, band)) || isKeyboard(n)) return
    if (phone && (n === liveText || isVisionKit(n))) return
    if (n !== tree && tree.children.includes(n) && holdsKeyboard(n) && !holdsApp(n)) return
    let text = parentText
    if (has(n.text) || has(n.id)) {
      const t = has(n.text) ? squash(n.text) : undefined
      if (
        has(n.id) ||
        t === undefined ||
        parentText === undefined ||
        norm(t) !== norm(parentText)
      ) {
        const f: Omit<Flat, 'order'> = { role: n.role }
        if (t !== undefined) f.text = t
        if (has(n.id)) f.id = n.id
        if (n.bounds) f.bounds = n.bounds
        else if (box) f.within = box
        out.push(f)
      }
      if (t !== undefined) text = t
    }
    for (const c of n.children) walk(c, text, n.bounds ?? box)
  }
  walk(tree, undefined, undefined)
  // A node without bounds keeps the place of the node before it in document order.
  let last: [number, number] = [-1, -1]
  const keyed = out.map((f, i) => {
    if (f.bounds) last = [f.bounds[1], f.bounds[0]]
    return { f, y: last[0], x: last[1], i }
  })
  keyed.sort((p, q) => p.y - q.y || p.x - q.x || p.i - q.i)
  return keyed.map((k, order) => ({ ...k.f, order }))
}

/** Pairs a and b items that share a key, the i-th with the i-th, among those not yet matched. */
function pairByKey(
  a: Flat[],
  b: Flat[],
  key: (f: Flat) => string | undefined,
  matchedA: Set<number>,
  matchedB: Set<number>,
  pairs: [Flat, Flat][],
): void {
  const queue = new Map<string, Flat[]>()
  for (const f of b) {
    if (matchedB.has(f.order)) continue
    const k = key(f)
    if (k === undefined) continue
    const list = queue.get(k) ?? []
    list.push(f)
    queue.set(k, list)
  }
  for (const f of a) {
    if (matchedA.has(f.order)) continue
    const k = key(f)
    if (k === undefined) continue
    const other = queue.get(k)?.shift()
    if (!other) continue
    matchedA.add(f.order)
    matchedB.add(other.order)
    pairs.push([f, other])
  }
}

/** Indexes (into `seq`) of one longest strictly increasing subsequence. */
function lis(seq: number[]): Set<number> {
  const tails: number[] = []
  const prev = new Array<number>(seq.length).fill(-1)
  for (let i = 0; i < seq.length; i++) {
    const v = seq[i] as number
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if ((seq[tails[mid] as number] as number) < v) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) prev[i] = tails[lo - 1] as number
    tails[lo] = i
  }
  const keep = new Set<number>()
  let k = tails.length ? (tails[tails.length - 1] as number) : -1
  while (k !== -1) {
    keep.add(k)
    k = prev[k] as number
  }
  return keep
}

/** Longest common subsequence of two lists under `same`, as index pairs. */
export function lcs<T, U>(a: T[], b: U[], same: (x: T, y: U) => boolean): [number, number][] {
  const n = a.length
  const m = b.length
  const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    const row = t[i] as Uint32Array
    const next = t[i + 1] as Uint32Array
    for (let j = m - 1; j >= 0; j--)
      row[j] = same(a[i] as T, b[j] as U)
        ? (next[j + 1] as number) + 1
        : Math.max(next[j] as number, row[j + 1] as number)
  }
  const out: [number, number][] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (same(a[i] as T, b[j] as U)) {
      out.push([i, j])
      i++
      j++
    } else if (((t[i + 1] as Uint32Array)[j] as number) >= ((t[i] as Uint32Array)[j + 1] as number))
      i++
    else j++
  }
  return out
}

/** Matching, then text changes, moves, additions and removals, with the nodes' bounds. */
export function diffTreesPlaced(treeA: ElementNode, treeB: ElementNode, phone: boolean): TreeDiff {
  const a = flatten(treeA, phone)
  const b = flatten(treeB, phone)
  const matchedA = new Set<number>()
  const matchedB = new Set<number>()
  const pairs: [Flat, Flat][] = []

  // 1. Same id. 2. Same text and role.
  pairByKey(a, b, (f) => f.id, matchedA, matchedB, pairs)
  pairByKey(
    a,
    b,
    (f) => (f.text === undefined ? undefined : `${f.role}\u0000${norm(f.text)}`),
    matchedA,
    matchedB,
    pairs,
  )

  // Pairs that kept their order are anchors; the others changed places.
  pairs.sort((p, q) => p[0].order - q[0].order)
  const inOrder = lis(pairs.map((p) => p[1].order))
  const anchors = pairs.filter((_, i) => inOrder.has(i))

  // 3. Between anchors, the rest lined up by role: a node at the same place whose text changed.
  const bounds = [
    { a: -1, b: -1 },
    ...anchors.map((p) => ({ a: p[0].order, b: p[1].order })),
    { a: Infinity, b: Infinity },
  ]
  for (let g = 0; g + 1 < bounds.length; g++) {
    const lo = bounds[g] as { a: number; b: number }
    const hi = bounds[g + 1] as { a: number; b: number }
    const ga = a.filter((f) => !matchedA.has(f.order) && f.order > lo.a && f.order < hi.a)
    const gb = b.filter((f) => !matchedB.has(f.order) && f.order > lo.b && f.order < hi.b)
    for (const [i, j] of lcs(ga, gb, (x, y) => x.role === y.role && !x.id && !y.id)) {
      const x = ga[i] as Flat
      const y = gb[j] as Flat
      matchedA.add(x.order)
      matchedB.add(y.order)
      pairs.push([x, y])
    }
  }

  const changes: { placed: PlacedChange; at: number[] }[] = []
  const shifted: { a: Rect; b: Rect }[] = []
  const base = (f: Flat): { id?: string; role: string } =>
    f.id ? { id: f.id, role: f.role } : { role: f.role }
  const named = (f: Flat): { id?: string; role: string; text?: string } =>
    f.text === undefined ? base(f) : { ...base(f), text: f.text }
  const pos = (f: Flat) => [f.bounds?.[1] ?? 0, f.bounds?.[0] ?? 0, f.order]
  const place = (change: TreeChange, at: number[], fa?: Flat, fb?: Flat) => {
    const placed: PlacedChange = { change }
    if (fa?.bounds) placed.a = fa.bounds
    if (fb?.bounds) placed.b = fb.bounds
    if (fa?.within) placed.inA = fa.within
    if (fb?.within) placed.inB = fb.within
    changes.push({ placed, at })
  }

  // Shifts of matched pairs with bounds, in A's reading order, to tell a move from a scroll.
  const shiftOf = (p: [Flat, Flat]): [number, number] | undefined =>
    p[0].bounds && p[1].bounds
      ? [p[1].bounds[0] - p[0].bounds[0], p[1].bounds[1] - p[0].bounds[1]]
      : undefined
  pairs.sort((p, q) => p[0].order - q[0].order)
  // The pairs that moved, in reading order. Their neighbors are looked for among them, not among
  // every node: a dialog over a page reads interleaved with the page by height, so the page's
  // still nodes would sit between the dialog's moved ones (v6's bo-reject).
  const movers = pairs.filter((p) => {
    const s = shiftOf(p)
    return s !== undefined && Math.max(Math.abs(s[0]), Math.abs(s[1])) > MOVE_MIN
  })

  for (const p of pairs) {
    const [x, y] = p
    if (x.text !== undefined && y.text !== undefined && x.text !== y.text)
      place({ kind: 'text', ...base(y), from: x.text, to: y.text }, pos(y), x, y)
    else if ((x.text === undefined) !== (y.text === undefined))
      place({ kind: 'text', ...base(y), from: x.text ?? '', to: y.text ?? '' }, pos(y), x, y)
    // Only an id pairs nodes of two roles. `group` and `text` are both "no
    // role": the iOS tree gives one id either from run to run, so only a real role counts.
    if (x.role !== y.role && !(GENERIC.has(x.role) && GENERIC.has(y.role)))
      place({ kind: 'role', ...named(y), from: x.role }, pos(y), x, y)

    const s = shiftOf(p)
    if (!s || Math.max(Math.abs(s[0]), Math.abs(s[1])) <= MOVE_MIN) continue
    const i = movers.indexOf(p)
    const neighbors = [movers[i - 1], movers[i + 1]].filter((n): n is [Flat, Flat] => !!n)
    const withNeighbors = neighbors.some((n) => {
      const t = shiftOf(n) as [number, number]
      return Math.abs(t[0] - s[0]) <= SAME_SHIFT && Math.abs(t[1] - s[1]) <= SAME_SHIFT
    })
    // Two nodes that moved by the same vector kept their order between them, whatever the nodes
    // around them did; a node that moved alone, or against its neighbors, is a move.
    if (withNeighbors) {
      shifted.push({ a: x.bounds as Rect, b: y.bounds as Rect })
      continue
    }
    place({ kind: 'moved', ...named(y), dx: s[0], dy: s[1] }, pos(y), x, y)
  }
  for (const f of a) if (!matchedA.has(f.order)) place({ kind: 'removed', ...named(f) }, pos(f), f)
  for (const f of b)
    if (!matchedB.has(f.order)) place({ kind: 'added', ...named(f) }, pos(f), undefined, f)

  changes.sort((p, q) => {
    for (let k = 0; k < 3; k++) {
      const d = (p.at[k] as number) - (q.at[k] as number)
      if (d) return d
    }
    return 0
  })
  return { changes: changes.map((c) => c.placed), shifted }
}

export function diffTrees(a: ElementNode, b: ElementNode, phone: boolean): TreeChange[] {
  return diffTreesPlaced(a, b, phone).changes.map((c) => c.change)
}

const quote = (s: string) => `"${s.length > 80 ? `${s.slice(0, 79)}…` : s}"`

/** One plain English line, with the id in parentheses when there is one. */
export function sentence(c: TreeChange): string {
  const what = (text?: string) => `${c.role}${text === undefined ? '' : ` ${quote(text)}`}`
  const id = c.id ? ` (${c.id})` : ''
  switch (c.kind) {
    case 'text':
      return `${quote(c.from)} became ${quote(c.to)} (${c.role}${c.id ? ` ${c.id}` : ''})`
    case 'added':
      return `Added ${what(c.text)}${id}`
    case 'removed':
      return `Removed ${what(c.text)}${id}`
    case 'role':
      return `${c.from}${c.text === undefined ? '' : ` ${quote(c.text)}`} became ${c.role}${id}`
    case 'moved': {
      const way = [
        c.dy > 0 ? `down ${c.dy}` : c.dy < 0 ? `up ${-c.dy}` : '',
        c.dx > 0 ? `right ${c.dx}` : c.dx < 0 ? `left ${-c.dx}` : '',
      ].filter(Boolean)
      return `Moved ${what(c.text)} ${way.join(' and ')}${id}`
    }
  }
}
