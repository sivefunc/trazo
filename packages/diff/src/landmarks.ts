// Landmarks taken from an accepted capture (spec 6.4, arrival check): what the screen must show
// for a run to have landed on it, when its flow step lists none. Only what stays the same from run
// to run: ids that carry no record number, and short labels without numbers, dates or times.

import type { Selector } from '@trazo/format'
import { type ElementNode, findBy } from '@trazo/provider-api'
import type { Rect } from './regions.ts'
import { flatten } from './tree.ts'

const MIN = 2
const MAX = 5
const TEXT_MAX = 40

// An id with any digit in it can carry a record (`request-status-1001`, `row-52`, a UUID), which
// changes with the data; ids are plentiful, so a stable `step-2` is a small loss. A system id
// (`com.android.systemui:id/clock`, `android:id/content`) is not the app's.
const VOLATILE_ID = /\d|[:/]/
// A number, a date or a time anywhere, or a word that names a day, a month or a moment, in English
// or Spanish. A whole word only: no letter (accented ones too) on either side.
const VOLATILE_TEXT = new RegExp(
  `\\d|(?<!\\p{L})(${[
    'today|yesterday|tomorrow|now|ago',
    'mon(day)?|tue(sday)?|wed(nesday)?|thu(rsday)?|fri(day)?|sat(urday)?|sun(day)?',
    'jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?',
    'oct(ober)?|nov(ember)?|dec(ember)?',
    'hoy|ayer|anteayer|mañana|ahora|ahorita|hace',
    'lun(es)?|mart(es)?|mi[ée]r(coles)?|jue(ves)?|vie(rnes)?|s[áa]b(ado)?|dom(ingo)?',
    'ene(ro)?|feb(rero)?|marzo|abr(il)?|mayo|jun(io)?|jul(io)?|ago(sto)?|sep(t(iembre)?)?',
    'oct(ubre)?|nov(iembre)?|dic(iembre)?',
  ].join('|')})(?!\\p{L})`,
  'iu',
)
// What a person types is not the screen's own text.
const FIELD = /text ?field|textbox|edit|input|search|combobox/i

function inside(b: Rect | undefined, masks: Rect[]): boolean {
  if (!b) return false
  const cx = b[0] + b[2] / 2
  const cy = b[1] + b[3] / 2
  return masks.some(([x, y, w, h]) => cx >= x && cx <= x + w && cy >= y && cy <= y + h)
}

export interface LandmarkOptions {
  phone: boolean
  /** In the tree's units: what lies inside one changes by design. */
  masks?: Rect[]
  /**
   * The target's `statuses:` selectors: an element one matches, and what it holds, comes and goes
   * with the data (an empty-state message, an offline banner), so it is no landmark.
   */
  statuses?: Selector[]
  /** The trees of the screen's other `ok` captures in the same run: a landmark is on each. */
  visits?: ElementNode[]
  /**
   * The latest tree of each of the target's other screens on the profile: what is on half of them
   * or more is the app's frame (a toolbar, the screen container), not this screen's.
   */
  others?: ElementNode[]
}

/**
 * 2 to 5 landmarks from a capture's element tree, ids first, then short texts, each group from the
 * top of the screen down; none when fewer than 2 qualify. `phone`: the status bar and keyboard are
 * left out. The other options leave out what is not the screen's own (see `LandmarkOptions`).
 */
export function pickLandmarks(tree: ElementNode, opts: LandmarkOptions): Selector[] {
  const masks = opts.masks ?? []
  const nodes = flatten(tree, opts.phone).filter((n) => !inside(n.bounds, masks))
  // Every id and text inside an element a status selector matches.
  const marked = new Set<string>()
  for (const m of opts.statuses ?? []) {
    const hit = findBy(tree, m)
    if (!hit) continue
    for (const f of flatten(hit, false)) {
      if (f.id) marked.add(`id:${f.id}`)
      if (f.text) marked.add(`text:${f.text.toLowerCase()}`)
    }
  }
  const visits = opts.visits ?? []
  const others = opts.others ?? []
  const own = (key: string, sel: Selector) =>
    !marked.has(key) &&
    visits.every((t) => findBy(t, sel)) &&
    (others.length === 0 || others.filter((t) => findBy(t, sel)).length * 2 < others.length)
  const out: Selector[] = []
  const seen = new Set<string>()
  for (const n of nodes) {
    if (out.length >= MAX) break
    const key = `id:${n.id}`
    if (!n.id || VOLATILE_ID.test(n.id) || seen.has(key)) continue
    seen.add(key)
    if (own(key, { id: n.id })) out.push({ id: n.id })
  }
  for (const n of nodes) {
    if (out.length >= MAX) break
    const t = n.text?.trim()
    if (!t || t.length < 2 || t.length > TEXT_MAX || n.id || FIELD.test(n.role)) continue
    const key = `text:${t.toLowerCase()}`
    if (VOLATILE_TEXT.test(t) || !/\p{L}/u.test(t) || seen.has(key)) continue
    seen.add(key)
    if (own(key, t)) out.push(t)
  }
  return out.length >= MIN ? out : []
}

/** Image-pixel rectangles (a step's stored masks) in tree units, given image pixels per unit. */
export function toTreeUnits(rects: Rect[], scale: number): Rect[] {
  return rects.map(([x, y, w, h]) => [x / scale, y / scale, w / scale, h / scale])
}
