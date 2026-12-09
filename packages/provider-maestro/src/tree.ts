// `inspect_screen` JSON to the shared ElementNode tree. Pure.
//
// The payload has `ui_schema` (abbreviations and defaults) and `elements` (the tree, children in
// `c`). iOS puts a React Native `Text` in `a11y`, Android in `txt`, so the text is `txt`, else
// `a11y`, else `val`, except an iOS control whose `txt` is only its state (below).
// A key left out has its default, which for text is ''.

import { collapse, type ElementNode } from '@trazo/provider-api'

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
  else if (text !== undefined && children.length === 0) role = 'text'
  const out: ElementNode = { role, children }
  if (text !== undefined) out.text = text
  const id = nonEmpty(raw.rid)
  if (id !== undefined) out.id = id
  const bounds = parseBounds(raw.b)
  if (bounds) out.bounds = bounds
  return out
}

/** Parses and normalizes one `inspect_screen` answer, then collapses it. */
export function normalize(payload: string | Payload): ElementNode {
  const data: Payload = typeof payload === 'string' ? (JSON.parse(payload) as Payload) : payload
  const android = data.ui_schema?.platform === 'android'
  const elements = Array.isArray(data.elements)
    ? data.elements
    : data.elements
      ? [data.elements]
      : []
  return collapse({ role: 'group', children: elements.map((e) => node(e, android)) })
}
