// `inspect_screen` JSON to the shared ElementNode tree. Pure.
//
// The payload has `ui_schema` (abbreviations and defaults) and `elements` (the tree, children in
// `c`). iOS puts a React Native `Text` in `a11y`, Android in `txt`, so the text is `txt`, else
// `a11y`, else `val`, except an iOS control whose `txt` is only its state (below).
// A key left out has its default, which for text is ''.

import type { Selector } from '@trazo/format'
import { collapse, type ElementNode, findBy } from '@trazo/provider-api'

interface Raw {
  b?: string
  txt?: string
  a11y?: string
  val?: string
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
