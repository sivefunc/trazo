// One step to Maestro commands. Pure: the provider sends the result through `run`, and the
// replay file is the same commands one after another.

import { basename, extname } from 'node:path'
import {
  type Action,
  type FlowPermissions,
  held,
  isJsonObject,
  type PermissionName,
  type PermissionValue,
  type ResolvedStep,
  type ScreenExpect,
  type Selector,
  uploadPath,
} from '@trazo/format'
import { stringify } from 'yaml'

export type PhonePlatform = 'ios' | 'android'

export interface CompileContext {
  platform: PhonePlatform
  scheme?: string // the app's deep-link scheme, for `open:`
  configDir?: string // `upload` files are relative to it
  /** The file `upload` hands the picker: the provider's fresh copy of `file`, with a unique name. */
  media?: (file: string) => string
  /** `settle: quick` (speed spec 3.4): every `tapOn` waits less for the screen to settle. */
  quick?: boolean
  /** The target's `notificationLink`, for `notify` on Android. */
  notificationLink?: string
}

export type Command = string | Record<string, unknown>

/**
 * A piece of a step. `run`: commands for one `run` call; `fallback` is the same piece with the
 * text of an `{ id, text }` selector, tried once when the id is not found. `read`: an
 * `expect.text`, which the provider checks by reading the tree. `picker`: on Android, waiting until
 * the open photo picker shows the photo just added as its newest (`picker.ts`). `erase`: emptying
 * the field `type` just tapped, by as many characters as the tree shows in it (`eraseCount`).
 * `place`: for the system Files picker, putting the file where it finds it: on iOS a copy in the
 * simulator's On My iPhone, removed when the session stops; on Android, waiting until the media
 * library has the file (the picker's Recent lists the library's files): a photo `addMedia` added,
 * or, with `push`, a file the provider pushes to that path on the device and has scanned.
 * `openIn`: on iOS, after `openLink`, answering «Open in "<app>"?» when it shows. The provider reads
 * the screen for the question and sends `answer` only when it is there; `commands` is Maestro's own
 * conditional answer, for the replay file and for a step whose screen cannot be read.
 * `touches`: the element an action's tap lands on (`tap`, `click`, `longPress`, the field of a
 * `type`, the element a `swipe` starts on). After typing, the provider waits until the keyboard is
 * off it before the tap (`underKeyboard`).
 * `hold`: a `longPress` with `hold`, refused on both phones at run time: no way of holding reached the app as
 * a held press and a release (2026-12-12). `commands` is Maestro's `longPressOn`, 3 s, for the replay file.
 * `cold`: `restart` and `link`, outside Maestro but for the link and the home key: the app's process
 * ends (its data kept), then the app starts again, by its launcher or by `link`; on iOS an `openIn`
 * piece follows a link. `commands` are Maestro's nearest, for the replay file.
 * `notify`: delivering a notification, outside Maestro (`xcrun simctl`, `adb`) but for the home
 * key and, on Android, the app's link that posts it (`link`). `tapNotification`: tapping it;
 * `commands` are Maestro's, and on Android the provider first opens the notification shade.
 */
export type Piece =
  | {
      kind: 'run'
      what: string
      commands: Command[]
      fallback?: Command[]
      of?: { id: string; text?: string } // the selector `fallback` is for
      hint?: string
      touches?: Selector
    }
  | { kind: 'read'; what: string; of: Selector; equals: string; timeout: number }
  | { kind: 'picker'; what: string; file: string; timeout: number; hint: string }
  | { kind: 'erase'; what: string; of: Selector }
  | { kind: 'hold'; what: string; of: Selector; ms: number; timeout: number; commands: Command[] }
  | { kind: 'place'; what: string; file: string; timeout: number; push?: string }
  | { kind: 'openIn'; what: string; answer: Command[]; commands: Command[] }
  | { kind: 'notify'; what: string; payload: string; app: 'background' | 'closed'; link?: string }
  | { kind: 'cold'; what: string; link?: string; commands: Command[] }
  | { kind: 'tapNotification'; what: string; text: string; commands: Command[]; hint?: string }

export const DEFAULT_TIMEOUT = 15000
/**
 * How many characters `type` erases when it cannot read the field. Maestro's `eraseText` erases 50
 * when it is not told a count, which leaves the end of a longer text in the field, and Maestro has
 * no command that empties a field whatever its length. Each character is one key event: on an
 * Android emulator 500 took 30 s to 2 min, so the provider erases what the tree shows in the field
 * (`eraseCount`) and uses this count only when the field is not found by its id, and in the replay
 * file, which cannot read the screen.
 */
export const ERASE_CHARACTERS = 500

export function eraseText(count: number): Command {
  return { eraseText: { charactersToErase: count } }
}

/**
 * Maestro matches `text:` and `id:` as a regular expression on the whole value, ignoring case.
 * Escaping makes "Are you already registered?" or "#1001 (Repair)" match only themselves.
 */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}

/**
 * A selector as Maestro takes it: a bare string is text; `{ id, text }` is the id, or its text; `contains` is its
 * piece with anything around it (Maestro's `.` takes a line break too), whatever space the screen has between two words.
 */
export function selector(sel: Selector, useText = false): string | { id: string } {
  if (typeof sel === 'string') return escapeRegExp(sel)
  if ('contains' in sel) {
    const piece = sel.contains.trim()
    // A value that came empty: `.*.*` would be any element.
    if (piece === '') throw new Error('`contains` has nothing to look for: its text is empty.')
    return `.*${escapeRegExp(piece).replace(/\s+/g, '[\\s\\u00a0]+')}.*`
  }
  if (!('id' in sel)) return escapeRegExp(sel.text)
  if (useText && sel.text !== undefined) return escapeRegExp(sel.text)
  return { id: escapeRegExp(sel.id) }
}

export function label(sel: Selector): string {
  if (typeof sel === 'string') return `"${sel}"`
  if ('contains' in sel) return `a text with "${sel.contains}"`
  return 'id' in sel ? `#${sel.id}` : `"${sel.text}"`
}

const hasFallback = (sel: Selector): boolean =>
  typeof sel === 'object' && 'id' in sel && sel.text !== undefined

/**
 * Text to type, in pieces none of which holds `${`: Maestro runs `${…}` in a command's string as
 * JavaScript, so "Total ${1+1}" would type "Total 2". Typed one after the other,
 * "Total $" and "{1+1}" give the text as written.
 */
export function literal(text: string): string[] {
  return text.split(/(?<=\$)(?=\{)/)
}

/** An id no screen has: `wait: { ms }` waits for it, optionally, as Maestro's pause. */
export const PAUSE_ID = 'trazo-pause-no-element-has-this-id'

function action(a: Action, ctx: CompileContext, useText: boolean): Command[] {
  const s = (sel: Selector) => selector(sel, useText)
  if (a === 'back' || 'back' in a) {
    // Maestro's `back` is Android only; on iOS the header's back button is tapped.
    return ctx.platform === 'android' ? ['back'] : [{ tapOn: { id: 'BackButton' } }]
  }
  if ('tap' in a) return [{ tapOn: s(a.tap) }]
  if ('click' in a) return [{ tapOn: s(a.click) }]
  if ('type' in a) return [{ tapOn: s(a.type.into) }] // then `erase`, then the text (compileStep)
  if ('scroll' in a) {
    if (typeof a.scroll === 'object')
      return [{ scrollUntilVisible: { element: s(a.scroll.to), direction: 'DOWN' } }]
    return a.scroll === 'down' ? ['scroll'] : [{ swipe: { direction: 'DOWN' } }]
  }
  if ('longPress' in a) return [{ longPressOn: s(held(a.longPress).on) }]
  if ('swipe' in a) {
    if (typeof a.swipe === 'string') return [{ swipe: { direction: a.swipe.toUpperCase() } }]
    // From the element's center to 90 % or 10 % of the screen (Maestro 2.13, AndroidDriver.kt and
    // IOSDriver.kt): an element near the right edge moves little to the right.
    return [{ swipe: { from: s(a.swipe.on), direction: a.swipe.direction.toUpperCase() } }]
  }
  if ('wait' in a) {
    // Maestro has no plain pause: waiting for an id no screen has, marked optional, times out after
    // `ms` and goes on.
    if ('ms' in a.wait)
      return [
        { extendedWaitUntil: { visible: { id: PAUSE_ID }, timeout: a.wait.ms, optional: true } },
      ]
    return [
      {
        extendedWaitUntil: { visible: s(a.wait.for), timeout: a.wait.timeout ?? DEFAULT_TIMEOUT },
      },
    ]
  }
  throw new Error(`\`${Object.keys(a)[0]}\` is not supported on ${ctx.platform}.`)
}

function actionSelector(a: Action): Selector | undefined {
  if (a === 'back' || 'back' in a) return undefined
  if ('swipe' in a) return typeof a.swipe === 'object' ? a.swipe.on : undefined
  if ('tap' in a) return a.tap
  if ('click' in a) return a.click
  if ('longPress' in a) return held(a.longPress).on
  if ('type' in a) return a.type.into
  if ('upload' in a) return a.upload.into
  if ('wait' in a) return 'for' in a.wait ? a.wait.for : undefined
  if ('scroll' in a) return typeof a.scroll === 'object' ? a.scroll.to : undefined
  return undefined
}

/** Whether the action's tap lands on its selector's element: `wait` and `scroll` only look for it. */
function touches(a: Action): boolean {
  if (a === 'back' || 'back' in a) return false
  return 'tap' in a || 'click' in a || 'longPress' in a || 'type' in a || 'swipe' in a
}

function actionName(a: Action): string {
  if (a === 'back' || 'back' in a) return 'back'
  const kind = Object.keys(a)[0] ?? ''
  const sel = actionSelector(a)
  if ('scroll' in a && typeof a.scroll === 'string') return `scroll ${a.scroll}`
  if ('longPress' in a) {
    const { on, hold } = held(a.longPress)
    return `longPress ${label(on)}${hold === undefined ? '' : ` for ${hold} ms`}`
  }
  if ('swipe' in a)
    return typeof a.swipe === 'string'
      ? `swipe ${a.swipe}`
      : `swipe ${a.swipe.direction} on ${label(a.swipe.on)}`
  if ('link' in a) return `link ${a.link.path} (app closed)`
  return sel === undefined ? kind : `${kind} ${label(sel)}`
}

function expectation(e: ScreenExpect, n: number): Piece {
  const timeout = e.timeout ?? DEFAULT_TIMEOUT
  if ('text' in e)
    return { kind: 'read', what: `expect ${n}`, of: e.text.of, equals: e.text.equals, timeout }
  if ('visible' in e) {
    const piece: Piece = {
      kind: 'run',
      what: `expect ${n}, ${label(e.visible)} visible`,
      commands: [{ extendedWaitUntil: { visible: selector(e.visible), timeout } }],
    }
    if (hasFallback(e.visible)) {
      piece.fallback = [{ extendedWaitUntil: { visible: selector(e.visible, true), timeout } }]
      piece.of = e.visible as { id: string; text?: string }
    }
    return piece
  }
  // Not visible: neither the id nor the text may show.
  const sels = hasFallback(e.notVisible)
    ? [selector(e.notVisible), selector(e.notVisible, true)]
    : [selector(e.notVisible)]
  return {
    kind: 'run',
    what: `expect ${n}, ${label(e.notVisible)} not visible`,
    commands: sels.map((s) => ({ extendedWaitUntil: { notVisible: s, timeout } })),
  }
}

/**
 * How each platform's system photo picker picks the newest photo, as seen with Maestro 2.13 and
 * `expo-image-picker` (iOS 27.2 simulator, Android API 36 emulator):
 * - iOS opens the picker with no permission prompt; its grid cells have the id
 *   `PXGGridLayout-Info`, newest first, and tapping one picks it and returns to the app.
 * - Android opens a bottom sheet whose photos read "Photo taken on <date>" and videos "Video taken on
 *   <date> with duration <time>", newest first, together (a video was missed for an older photo); tapping
 *   one selects it, and "Done" returns to the app, even for one photo. These are labels, with no
 *   ids, in the picker's language: the device prep sets the picker alone to English (Android 13
 *   and later), so they read the same whatever the device's language (`PICKER_APPS`).
 */
export const PICK_NEWEST: Record<PhonePlatform, { commands: Command[]; hint: string }> = {
  ios: {
    commands: [{ tapOn: { id: 'PXGGridLayout-Info', index: 0 } }],
    hint: "The system photo picker's grid (`PXGGridLayout-Info`) was not found.",
  },
  android: {
    commands: [{ tapOn: { text: '(?:Photo|Video) taken on .*', index: 0 } }, { tapOn: 'Done' }],
    hint: 'The system photo picker\'s English labels ("Photo taken on …", "Done") were not found. Trazo sets the picker to English for the run; on Android 12 or older it cannot, and the device language must be English.',
  },
}

/**
 * The id of a file's cell in the iOS Files picker: its name without the extension, a comma, a
 * space, the extension ("proof-1.png" is "proof-1, png"). Seen on an iOS 27.2 simulator.
 */
export function filesCellId(name: string): string {
  const ext = extname(name)
  return ext === '' ? name : `${name.slice(0, -ext.length)}, ${ext.slice(1)}`
}

/**
 * How each platform's system Files picker picks a file by its name, as seen with Maestro 2.13 and
 * `expo-document-picker` (iOS 27.2 simulator in English, Android API 36 emulator):
 * - iOS opens the picker on "Recents". The "Browse" tab opens On My iPhone, or, when the picker was
 *   last left elsewhere, the list of places (not seen; then "On My iPhone" is tapped). Each file is
 *   a cell with the id `filesCellId(name)`; tapping it picks the file and returns to the app.
 *   "Browse" and "On My iPhone" follow the simulator's language.
 * - Android opens DocumentsUI on "Recent", which lists the media library's files, the photos in
 *   Pictures and the files in Download alike; each file's `android:id/title` is its name. Tapping
 *   it picks it and returns to the app. The name does not depend on the language.
 *   Recent can open without a photo the library already has, and stays so: the first photo of a
 *   session, with no other photo on the device, showed "No items" for the whole wait (API 36
 *   emulator, 2026-12-17: 5 times out of 5; the next photo of the same session showed). A pull to
 *   refresh lists it, so when the file is not there after 5 s Trazo pulls the list down once.
 */
export const PICK_FILE: Record<
  PhonePlatform,
  (name: string) => { commands: Command[]; hint: string }
> = {
  ios: (name) => {
    // A new object each time: one shared object would go to YAML as an anchor and aliases.
    const cell = () => ({ id: escapeRegExp(filesCellId(name)) })
    return {
      commands: [
        { tapOn: 'Browse' },
        { extendedWaitUntil: { visible: cell(), timeout: 5000, optional: true } },
        { runFlow: { when: { notVisible: cell() }, commands: [{ tapOn: 'On My iPhone' }] } },
        { extendedWaitUntil: { visible: cell(), timeout: DEFAULT_TIMEOUT } },
        { tapOn: cell() },
      ],
      hint: `The system Files picker did not show "${name}" (id "${filesCellId(name)}") in On My iPhone. Trazo reaches it through the "Browse" tab and the "On My iPhone" place, by their English labels: the simulator's language must be English.`,
    }
  },
  android: (name) => {
    const title = () => ({ id: 'android:id/title', text: escapeRegExp(name) })
    return {
      commands: [
        { extendedWaitUntil: { visible: title(), timeout: 5000, optional: true } },
        {
          runFlow: {
            when: { notVisible: title() },
            commands: [{ swipe: { start: '50%, 30%', end: '50%, 75%', duration: 400 } }],
          },
        },
        { extendedWaitUntil: { visible: title(), timeout: DEFAULT_TIMEOUT } },
        { tapOn: title() },
      ],
      hint: `The system Files picker (DocumentsUI) did not show "${name}" (\`android:id/title\`) in its Recent files, also after pulling the list down to refresh it. Trazo picks from Recent, where the picker opens; a picker that opens on another place is not handled.`,
    }
  },
}

/**
 * The images Maestro 2.13's `addMedia` takes (`MediaExt`: also `mp4`), which reach the photo
 * library's images: on Android every other file, a video too, is pushed to Download instead.
 */
const PHOTO = new Set(['.png', '.jpg', '.jpeg', '.gif'])
export const isPhoto = (file: string) => PHOTO.has(extname(file).toLowerCase())

/** Where the provider pushes a file for the Android Files picker. */
export const DOWNLOAD = '/sdcard/Download'

/**
 * `upload` with `picker: files` on a phone: the file goes where the system Files picker finds it
 * (`place`), `into` opens the picker, and the picker takes the file by its name: the file's own
 * name when the device has no file by it, else a numbered one (the provider's fresh copy, `media`).
 * On Android `addMedia` adds a photo to the photo library first; any other file the provider
 * pushes to Download.
 */
function uploadFile(file: string, open: Piece, what: string, ctx: CompileContext): Piece[] {
  const name = basename(file)
  const pick = PICK_FILE[ctx.platform](name)
  const pieces: Piece[] = []
  const photo = ctx.platform === 'android' && isPhoto(file)
  if (photo)
    pieces.push({ kind: 'run', what: `${what}, add the file`, commands: [{ addMedia: [file] }] })
  const place: Extract<Piece, { kind: 'place' }> = {
    kind: 'place',
    what:
      ctx.platform === 'ios'
        ? `${what}, put the file in On My iPhone`
        : photo
          ? `${what}, wait for the file in the photo library`
          : `${what}, put the file in Download`,
    file,
    timeout: DEFAULT_TIMEOUT,
  }
  if (ctx.platform === 'android' && !photo) place.push = `${DOWNLOAD}/${name}`
  pieces.push(place, open, {
    kind: 'run',
    what: `${what}, pick the file`,
    commands: pick.commands,
    hint: pick.hint,
  })
  return pieces
}

/**
 * `upload` on a phone: the file goes into the photo library (a fresh copy, so it is the newest
 * photo), `into` opens the system picker, and the picker takes the newest photo. On Android the
 * picker can lag behind the library, so the pick waits until it shows the new photo.
 */
function upload(
  a: { upload: { into: Selector; file: string; picker?: 'photos' | 'files' } },
  what: string,
  ctx: CompileContext,
): Piece[] {
  const file = ctx.media?.(a.upload.file) ?? uploadPath(ctx.configDir ?? '.', a.upload.file)
  const open: Piece = {
    kind: 'run',
    what: `${what}, open the picker`,
    commands: [{ tapOn: selector(a.upload.into) }],
  }
  if (hasFallback(a.upload.into)) {
    open.fallback = [{ tapOn: selector(a.upload.into, true) }]
    open.of = a.upload.into as { id: string; text?: string }
  }
  if (a.upload.picker === 'files') return uploadFile(file, open, what, ctx)
  const pick = PICK_NEWEST[ctx.platform]
  const pieces: Piece[] = [
    { kind: 'run', what: `${what}, add the photo`, commands: [{ addMedia: [file] }] },
    open,
  ]
  if (ctx.platform === 'android')
    pieces.push({
      kind: 'picker',
      what: `${what}, wait for the photo in the picker`,
      file,
      timeout: DEFAULT_TIMEOUT,
      hint: pick.hint,
    })
  pieces.push({
    kind: 'run',
    what: `${what}, pick the photo`,
    commands: pick.commands,
    hint: pick.hint,
  })
  return pieces
}

/**
 * iOS asks «Open in "<app>"?» when a link to the app's scheme comes from outside it, as Maestro's
 * `openLink` does on the simulator, and the alert stays over the app, and over the flows after it,
 * until someone answers. When it shows, «Open»; the simulator's language picks the words.
 */
export const OPEN_IN_QUESTION = 'Open in .+\\?|¿Abrir en .+\\?'
export const OPEN_IN_ANSWER: Command = { tapOn: 'Open|Abrir' }
/**
 * Maestro's own answer: a `when: visible` waits up to 7 s for the question when it never shows
 * (Maestro 2.13), so the run reads the screen itself (`openIn`) and uses this only when it cannot.
 */
export const ANSWER_OPEN_IN: Command = {
  runFlow: { when: { visible: OPEN_IN_QUESTION }, commands: [OPEN_IN_ANSWER] },
}

/** How long a tap waits for the screen to settle with `settle: quick`, in ms (speed spec 3.4). */
export const QUICK_SETTLE_MS = 500

/**
 * A `tapOn` with Maestro's `waitToSettleTimeoutMs`, in any command, also inside a `runFlow`.
 * It bounds only Maestro's fallback that compares hierarchies, not the fixed screen checks before
 * it (iOS: up to 3 s of screenshots; Android: 750 ms). A bare text selector becomes `{ text }`.
 */
export function quickTaps(command: Command): Command {
  if (typeof command === 'string') return command
  return Object.fromEntries(
    Object.entries(command).map(([key, value]) => {
      if (key === 'tapOn') {
        const sel = typeof value === 'string' ? { text: value } : (value as object)
        return [key, { ...sel, waitToSettleTimeoutMs: QUICK_SETTLE_MS }]
      }
      if (key === 'runFlow' && value !== null && typeof value === 'object' && 'commands' in value) {
        const flow = value as { commands: Command[] }
        return [key, { ...flow, commands: flow.commands.map(quickTaps) }]
      }
      return [key, value]
    }),
  )
}

/** The step's `open`, `do` and `expect`, in order, as pieces. Values must already be filled in. */
export function compileStep(step: ResolvedStep, ctx: CompileContext): Piece[] {
  const pieces = compilePieces(step, ctx)
  if (!ctx.quick) return pieces
  return pieces.map((p) => {
    if (p.kind === 'openIn')
      return { ...p, answer: p.answer.map(quickTaps), commands: p.commands.map(quickTaps) }
    if (p.kind === 'tapNotification') return { ...p, commands: p.commands.map(quickTaps) }
    if (p.kind !== 'run') return p
    const q: Piece = { ...p, commands: p.commands.map(quickTaps) }
    if (p.fallback) q.fallback = p.fallback.map(quickTaps)
    return q
  })
}

/**
 * Where `tapNotification` taps on iOS: the middle of the banner, which drops from the top of the
 * screen. The banner is not in the tree Maestro reads (iOS 27.2 simulator, Maestro 2.13), so it is
 * tapped by its place. 10 % of the height is the banner's middle on an iPhone 18 Pro (402×874 pt,
 * banner centered at 201,90).
 */
export const BANNER_POINT = '50%,10%'

/** How long the Android notification shade is looked at for the notification, in ms. */
export const SHADE_WAIT_MS = 10000

/** The payload as `{payload}` takes it in a `notificationLink`: UTF-8, base64url, no padding. */
export const linkPayload = (payload: string) => Buffer.from(payload, 'utf8').toString('base64url')

/** `notify` and `tapNotification`, which go outside Maestro in part. Undefined for any other action. */
function notification(a: Action, i: number, ctx: CompileContext): Piece | undefined {
  if (typeof a !== 'object') return undefined
  if ('notify' in a) {
    const what = `action ${i + 1}, notify (app ${a.notify.app})`
    const { payload, app } = a.notify
    if (ctx.platform === 'ios') {
      if (!isJsonObject(payload))
        throw new Error(
          `Action ${i + 1}: on iOS the payload goes to \`xcrun simctl push\`, which takes a JSON object (the APNs body); this one is not.`,
        )
      return { kind: 'notify', what, payload, app }
    }
    if (!ctx.notificationLink || !ctx.scheme)
      throw new Error(
        `Action ${i + 1}: on Android \`notify\` opens the target's \`notificationLink\` through its \`scheme\`; the target needs both.`,
      )
    const path = ctx.notificationLink.replaceAll('{payload}', linkPayload(payload))
    return {
      kind: 'notify',
      what,
      payload,
      app,
      link: `${ctx.scheme}://${path.replace(/^\//, '')}`,
    }
  }
  if ('tapNotification' in a) {
    const text = a.tapNotification
    const what = `action ${i + 1}, tap the notification "${text}"`
    if (ctx.platform === 'ios')
      return { kind: 'tapNotification', what, text, commands: [{ tapOn: { point: BANNER_POINT } }] }
    // Text that contains it, as Maestro matches the whole value: the shade shows the title alone.
    const contains = () => ({ text: `.*${escapeRegExp(text)}.*` })
    return {
      kind: 'tapNotification',
      what,
      text,
      commands: [
        { extendedWaitUntil: { visible: contains(), timeout: SHADE_WAIT_MS } },
        { tapOn: contains() },
      ],
      hint: `No notification whose text contains "${text}" showed in the notification shade within ${SHADE_WAIT_MS / 1000} s.`,
    }
  }
  return undefined
}

/** iOS, after a link: «Open in "<app>"?» answered when it shows. */
function openIn(what: string): Piece {
  // Copies: one shared object would go to YAML as an anchor and aliases.
  return {
    kind: 'openIn',
    what,
    answer: [structuredClone(OPEN_IN_ANSWER)],
    commands: [structuredClone(ANSWER_OPEN_IN)],
  }
}

function compilePieces(step: ResolvedStep, ctx: CompileContext): Piece[] {
  const pieces: Piece[] = []
  if (step.open !== undefined) {
    if (!ctx.scheme) throw new Error('`open:` needs the app target to have a `scheme`.')
    const link = `${ctx.scheme}://${step.open.replace(/^\//, '')}`
    const what = `open ${step.open}`
    pieces.push({ kind: 'run', what, commands: [{ openLink: link }] })
    if (ctx.platform === 'ios') pieces.push(openIn(what))
  }
  for (const [i, a] of (step.do ?? []).entries()) {
    const what = `action ${i + 1}, ${actionName(a)}`
    if (typeof a === 'object' && 'upload' in a) {
      pieces.push(...upload(a, what, ctx))
      continue
    }
    if (typeof a === 'object' && 'longPress' in a) {
      const { on, hold } = held(a.longPress)
      if (hold !== undefined) {
        pieces.push({
          kind: 'hold',
          what,
          of: on,
          ms: hold,
          timeout: DEFAULT_TIMEOUT,
          commands: [{ longPressOn: selector(on) }],
        })
        continue
      }
    }
    const notice = notification(a, i, ctx)
    if (notice) {
      pieces.push(notice)
      continue
    }
    if (typeof a === 'object' && 'drop' in a)
      throw new Error(
        `Action ${i + 1}: \`drop\` drags a file from the computer's disk onto a page, and a phone has no such disk; run the step on the web (\`only: [web]\`).`,
      )
    if (typeof a === 'object' && 'restart' in a) {
      pieces.push({ kind: 'cold', what, commands: ['stopApp', 'launchApp'] })
      continue
    }
    if (typeof a === 'object' && 'link' in a) {
      if (!ctx.scheme)
        throw new Error(`Action ${i + 1}: \`link\` needs the app target to have a \`scheme\`.`)
      const link = `${ctx.scheme}://${a.link.path.replace(/^\//, '')}`
      pieces.push({ kind: 'cold', what, link, commands: ['stopApp', { openLink: link }] })
      if (ctx.platform === 'ios') pieces.push(openIn(what))
      continue
    }
    let commands: Command[]
    try {
      commands = action(a, ctx, false)
    } catch (e) {
      throw new Error(`Action ${i + 1}: ${e instanceof Error ? e.message : String(e)}`)
    }
    const sel = actionSelector(a)
    const piece: Piece = { kind: 'run', what, commands }
    if (sel !== undefined && touches(a)) piece.touches = sel
    if (sel !== undefined && hasFallback(sel)) {
      piece.fallback = action(a, ctx, true)
      piece.of = sel as { id: string; text?: string }
    }
    pieces.push(piece)
    if (typeof a === 'object' && 'type' in a)
      pieces.push(
        { kind: 'erase', what, of: a.type.into },
        { kind: 'run', what, commands: literal(a.type.text).map((t) => ({ inputText: t })) },
      )
  }
  // `status` is the runner's, checked on the capture.
  for (const [i, e] of (step.expect ?? []).entries())
    if (!('status' in e)) pieces.push(expectation(e, i + 1))
  return pieces
}

/** The value iOS takes for `location`, by the flow's value (`xcrun simctl privacy`, through Maestro). */
const IOS_LOCATION = { allow: 'always', deny: 'never', unset: 'unset' } as const

/**
 * The start of every flow: the app fresh, with every permission it asks for granted up front
 * (spec 6.4), so no permission dialog stands between a step and its screen. Maestro grants all
 * when `permissions` is left out; it is written out so the run does not rest on that default. A
 * flow's `permissions:` go over it, by name:
 * - iOS `location` goes through `simctl privacy`, which takes `always`, `inuse`, `never` and
 *   `unset`, and Maestro 2.13 throws on `deny` (LocalSimulatorUtils.kt): `deny` is sent as `never`.
 * - Android `photos` is Maestro's `medialibrary`.
 */
export function launchApp(
  appId: string,
  platform: PhonePlatform,
  given: FlowPermissions = {},
): Command {
  const permissions: Record<string, string> = { all: 'allow' }
  for (const [name, value] of Object.entries(given) as [PermissionName, PermissionValue][]) {
    const key = platform === 'android' && name === 'photos' ? 'medialibrary' : name
    permissions[key] = platform === 'ios' && name === 'location' ? IOS_LOCATION[value] : value
  }
  return { launchApp: { appId, clearState: true, permissions } }
}

/** Commands as the YAML body of a Maestro flow. */
export function commandsYaml(commands: Command[]): string {
  // Maestro reads YAML 1.1, where a bare No, yes, on or 1:20 is not text: quote them.
  return commands.length === 0 ? '' : stringify(commands, { version: '1.1' })
}

/** A Maestro flow: the `appId` header, `---`, then the commands. */
export function flowYaml(appId: string, commands: Command[]): string {
  return `appId: ${appId}\n---\n${commandsYaml(commands)}`
}
