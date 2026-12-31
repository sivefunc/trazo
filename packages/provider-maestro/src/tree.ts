// `inspect_screen` JSON to the shared ElementNode tree. Pure.
//
// The payload has `ui_schema` (abbreviations and defaults) and `elements` (the tree, children in
// `c`). iOS puts a React Native `Text` in `a11y`, Android in `txt`, so the text is `txt`, else
// `a11y`, else `val`, except an iOS control whose `txt` is only its state (below).
// A key left out has its default, which for text is ''.

import type { Selector } from '@trazo/format'
import { collapse, type ElementNode, findBy } from '@trazo/provider-api'
import { selector } from './compile.ts'

interface Raw {
  b?: string
  txt?: string
  a11y?: string
  val?: string
  hint?: string
  rid?: string
  cls?: string
  c?: Raw[]
}

interface Payload {
  ui_schema?: { platform?: string }
  elements?: Raw | Raw[]
}

const roles: Record<string, string> = {
  Button: 'button',
  EditText: 'textbox',
  TextView: 'text',
  Switch: 'switch',
  ImageView: 'image',
}

const nonEmpty = (s: string | undefined): string | undefined =>
  s !== undefined && s.trim() !== '' ? s : undefined

/** "[x1,y1][x2,y2]" to [x, y, w, h]. */
export function parseBounds(b: string | undefined): ElementNode['bounds'] {
  const m = b?.match(/^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/)
  if (!m) return undefined
  const [x1, y1, x2, y2] = m.slice(1).map(Number) as [number, number, number, number]
  return [x1, y1, x2 - x1, y2 - y1]
}

const named = (n: ElementNode): boolean =>
  n.text !== undefined || n.id !== undefined || n.children.some(named)

function node(raw: Raw, android: boolean): ElementNode {
  const children = (raw.c ?? []).map((c) => node(c, android))
  // On iOS a control's `txt` can be its state, repeated from `val` ("radio button, unchecked"), while
  // its name is in `a11y`: then the name wins, or a radio row is never found by what it says.
  const stateOnly = !android && raw.txt !== undefined && raw.txt === raw.val
  const text =
    (stateOnly ? nonEmpty(raw.a11y) : undefined) ??
    nonEmpty(raw.txt) ??
    nonEmpty(raw.a11y) ??
    nonEmpty(raw.val)
  let role = 'group'
  if (android) role = roles[raw.cls?.split('.').pop() ?? ''] ?? 'group'
  // A child with no text and no id anywhere in it is dropped by `collapse`: it does not make the
  // node a group, or the same button reads `text` in one capture and `group` in the next.
  else if (text !== undefined && !children.some(named)) role = 'text'
  const out: ElementNode = { role, children }
  if (text !== undefined) out.text = text
  const id = nonEmpty(raw.rid)
  if (id !== undefined) out.id = id
  const bounds = parseBounds(raw.b)
  if (bounds) out.bounds = bounds
  return out
}

function parse(payload: string | Payload): { android: boolean; elements: Raw[] } {
  const data: Payload = typeof payload === 'string' ? (JSON.parse(payload) as Payload) : payload
  const android = data.ui_schema?.platform === 'android'
  const elements = Array.isArray(data.elements)
    ? data.elements
    : data.elements
      ? [data.elements]
      : []
  return { android, elements }
}

/** Parses and normalizes one `inspect_screen` answer, then collapses it. */
export function normalize(payload: string | Payload): ElementNode {
  const { android, elements } = parse(payload)
  return collapse({ role: 'group', children: elements.map((e) => node(e, android)) })
}

/**
 * How many characters empty the field a `type` names: the longest text the field, or anything
 * inside it, shows in `txt`, `a11y` or `val`, read from the raw answer, before any choice of one
 * of them. An empty field that shows a hint counts the hint: erasing past the start is harmless,
 * erasing too few leaves text behind. Only an id finds the field; with none, or an id on no
 * element, the answer is undefined and the caller erases its fixed count.
 */
export function eraseCount(payload: string | Payload, sel: Selector): number | undefined {
  if (typeof sel !== 'object' || !('id' in sel)) return undefined
  const find = (raws: Raw[]): Raw | undefined => {
    for (const r of raws) {
      if (r.rid?.trim() === sel.id) return r
      const inner = find(r.c ?? [])
      if (inner) return inner
    }
    return undefined
  }
  const field = find(parse(payload).elements)
  if (!field) return undefined
  const longest = (r: Raw): number =>
    Math.max(
      r.txt?.length ?? 0,
      r.a11y?.length ?? 0,
      r.val?.length ?? 0,
      ...(r.c ?? []).map(longest),
    )
  return longest(field)
}

/**
 * What is written in the field with this id, on iOS: there the tree names a field by its label (`a11y`), and what
 * was typed is in `val`, which repeats the placeholder (`hint`) while the field is empty. Undefined on Android, whose
 * `txt` is what was typed, and when the element has no value. A switch has one too, and no key tells it from a
 * field: this goes beside the element's name, never instead of it.
 */
export function writtenIn(payload: string | Payload, sel: Selector): string | undefined {
  if (typeof sel !== 'object' || !('id' in sel)) return undefined
  const { android, elements } = parse(payload)
  if (android) return undefined
  const find = (raws: Raw[]): string | undefined => {
    for (const r of raws) {
      const val = nonEmpty(r.val)?.trim()
      if (r.rid?.trim() === sel.id && val !== undefined) return val === r.hint?.trim() ? '' : val
      const inner = find(r.c ?? [])
      if (inner !== undefined) return inner
    }
    return undefined
  }
  return find(elements)
}

/**
 * Whether the screen shows an element with this id: an `{ id, text }` selector joins a call only
 * then. Its text on the screen proves nothing: the element with the id may come later, and the
 * text may be another element's (a title, a label).
 */
export function showsId(payload: string | Payload, id: string): boolean {
  return findBy(normalize(payload), { id }) !== undefined
}

/**
 * Whether an element's text, accessibility text or value matches `pattern` as Maestro matches
 * `text:`: the whole value, ignoring case, `.` also matching a line break. Throws on an answer
 * that is not JSON, so the caller can tell "not shown" from "not read".
 */
export function showsText(payload: string | Payload, pattern: string): boolean {
  const re = new RegExp(`^(?:${pattern})$`, 'is')
  const hit = (r: Raw): boolean =>
    [r.txt, r.a11y, r.val].some((t) => t !== undefined && re.test(t)) || (r.c ?? []).some(hit)
  return parse(payload).elements.some(hit)
}

// The keyboard's own nodes, the ones the diff leaves out (`packages/diff/src/tree.ts`): on Android
// the ids of its window, on iOS the nodes it puts inside the app's window. Not iOS's `Toolbar`: an
// app's bar above the keyboard is named so too, and one spans the whole screen.
const KEYBOARD =
  /^[\w.]*(inputmethod|honeyboard)[\w.]*:|^android:id\/(inputArea$|input_method_)|^inputView$|^UIKeyboardLayout/

type Box = [number, number, number, number]

/**
 * Whether an element shows the selector's text. A flow's text is literal: Maestro gets it escaped, so it matches
 * the whole value, any case. `contains`: a piece of it, and in no element inside (the smallest one that holds it).
 */
function saysOf(sel: Selector): (r: Raw) => boolean {
  const any = (r: Raw, test: (t: string) => boolean) =>
    [r.txt, r.a11y, r.val].some((t) => t !== undefined && test(t))
  if (typeof sel === 'object' && 'contains' in sel) {
    const re = new RegExp(`^(?:${selector(sel)})$`, 'is')
    const inside = (r: Raw): boolean => any(r, (t) => re.test(t)) || (r.c ?? []).some(inside)
    return (r) => any(r, (t) => re.test(t)) && !(r.c ?? []).some(inside)
  }
  const text = (typeof sel === 'string' ? sel : sel.text)?.toLowerCase()
  return (r) => text !== undefined && any(r, (t) => t.toLowerCase() === text)
}

/**
 * Whether the keyboard covers the middle of the element `sel` names, where Maestro taps it.
 * Undefined when the screen shows no such element with bounds: Maestro then looks for it as always.
 * An `{ id, text }` selector is found by the id, else by the text; a key of the keyboard is never
 * the element (a `tap: '0'` would otherwise wait on the key). The keyboard is the box around its
 * innermost nodes, the keys and bars: on Android its window starts with containers as tall as the
 * screen under the status bar (`android:id/inputArea`), which cover the app's whole screen as
 * boxes while the keys take the bottom (2026-12-10: every tap after typing waited, then failed).
 * An innermost node taller than half the screen (the tree's lowest edge) is no key and counts for
 * nothing: an `inputArea` with nothing inside, or the full-screen frame with no keys while the
 * keyboard comes in or goes out, would make the box the whole screen. Not each box on its own: a
 * tap between two keys would count as clear, and land on the keyboard. A small node away from the
 * keys (not seen) still stretches the box.
 */
export function underKeyboard(payload: string | Payload, sel: Selector): boolean | undefined {
  const found: Box[] = []
  let byId: Box | undefined
  let byText: Box | undefined
  const id = typeof sel === 'object' && 'id' in sel ? sel.id : undefined
  const says = saysOf(sel)
  const isKeyboard = (r: Raw) => r.rid !== undefined && KEYBOARD.test(r.rid.trim())
  /** A keyboard node's innermost keyboard nodes with bounds; itself when it holds none. */
  const inner = (r: Raw): Box[] => {
    const below = (r.c ?? []).flatMap((c) => (isKeyboard(c) ? inner(c) : innerOf(c)))
    if (below.length > 0) return below
    const box = parseBounds(r.b)
    return box ? [box] : []
  }
  // Keyboard nodes under a node that is not one (iOS keys have no id).
  const innerOf = (r: Raw): Box[] =>
    (r.c ?? []).flatMap((c) => (isKeyboard(c) ? inner(c) : innerOf(c)))
  const walk = (r: Raw) => {
    if (isKeyboard(r)) {
      found.push(...inner(r))
      return
    }
    const box = parseBounds(r.b)
    if (box && id !== undefined && byId === undefined && r.rid?.trim() === id) byId = box
    if (box && byText === undefined && says(r)) byText = box
    for (const c of r.c ?? []) walk(c)
  }
  const elements = parse(payload).elements
  for (const e of elements) walk(e)
  const target = byId ?? byText
  if (!target) return undefined
  // The screen's height: the lowest edge in the tree.
  const lowest = (r: Raw): number => {
    const box = parseBounds(r.b)
    return Math.max(box ? box[1] + box[3] : 0, ...(r.c ?? []).map(lowest))
  }
  const half = Math.max(0, ...elements.map(lowest)) / 2
  const keys = found.filter((k) => k[3] <= half)
  if (keys.length === 0) return false
  const left = Math.min(...keys.map((k) => k[0]))
  const top = Math.min(...keys.map((k) => k[1]))
  const right = Math.max(...keys.map((k) => k[0] + k[2]))
  const bottom = Math.max(...keys.map((k) => k[1] + k[3]))
  const x = target[0] + target[2] / 2
  const y = target[1] + target[3] / 2
  return x >= left && x < right && y >= top && y < bottom
}

/**
 * The middle of the element `sel` names, in the tree's units (Android pixels, iOS points: the ones
 * Maestro's `swipe` takes for `start` and `end`). An `{ id, text }` selector is found by the id,
 * else by the text; a text matches the whole value, any case, as a flow's text does. Undefined
 * when the screen shows no such element with bounds.
 */
export function centerOf(payload: string | Payload, sel: Selector): [number, number] | undefined {
  const id = typeof sel === 'object' && 'id' in sel ? sel.id : undefined
  const says = saysOf(sel)
  let byId: Box | undefined
  let byText: Box | undefined
  const walk = (r: Raw) => {
    const box = parseBounds(r.b)
    if (box && id !== undefined && byId === undefined && r.rid?.trim() === id) byId = box
    if (box && byText === undefined && says(r)) byText = box
    for (const c of r.c ?? []) walk(c)
  }
  for (const e of parse(payload).elements) walk(e)
  const box = byId ?? byText
  return box ? [Math.round(box[0] + box[2] / 2), Math.round(box[1] + box[3] / 2)] : undefined
}
