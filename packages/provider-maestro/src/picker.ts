// On Android a photo reaches the picker late, at times many seconds after `addMedia`: first the
// photo library has to find the file (seen: not yet after 15 s), then the picker's own copy of the
// library has to catch up (seen: an older photo still first after 15 s). Picked too early, the
// newest photo is an older one. So before the pick, Trazo has the media provider scan the file and
// bring the picker's copy up to date (`content call … scan_file`, `sync_providers`), and waits
// until the picker's newest photos are the library's. The picker labels each photo "Photo
// taken on <date>", to the minute: the picker is in step when its newest label is the new photo's
// minute and it shows as many photos of that minute as the library has. The Files picker's Recent
// lists the library's files too, by name, the photos in Pictures and the files in Download alike,
// so for it Trazo only waits until the library has the file (`waitForLibrary`). What a session put
// on the device goes at `stop` (`removeCommand`). The library is read with `adb`; all but the two
// waits is pure.

import { parseBounds } from './tree.ts'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A photo in the library: its name, and the time the picker sorts and labels it by. */
export interface LibraryPhoto {
  id: number
  name: string
  ms: number
}

/** `content query` rows, projected as `_id:_display_name:datetaken:date_modified`, as photos. */
export function parseRows(output: string): LibraryPhoto[] {
  const photos: LibraryPhoto[] = []
  for (const line of output.split('\n')) {
    const row =
      /\b_id=(\d+), _display_name=(.*), datetaken=(\d+|NULL), date_modified=(\d+|NULL)\s*$/.exec(
        line,
      )
    if (!row) continue
    const [, id, name, taken, modified] = row as unknown as [string, string, string, string, string]
    // A photo without a date taken (no EXIF date) is labeled and sorted by its file's date.
    const ms =
      taken !== 'NULL' ? Number(taken) : modified !== 'NULL' ? Number(modified) * 1000 : undefined
    if (ms !== undefined) photos.push({ id: Number(id), name, ms })
  }
  return photos
}

/** The minute a time falls in, in a time zone, as `2026-12-8 20:45`. */
export function minuteOf(ms: number, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    })
      .formatToParts(ms)
      .map((p) => [p.type, p.value]),
  )
  return `${Number(parts.year)}-${Number(parts.month)}-${Number(parts.day)} ${Number(parts.hour)}:${String(Number(parts.minute)).padStart(2, '0')}`
}

/**
 * The minute an English picker label names, as `minuteOf` writes it: "Photo taken on Dec 8, 2026
 * 8:45 PM", with or without the comma after the year, in 12 or 24 hours.
 */
export function labelMinute(label: string): string | undefined {
  const m =
    /\b([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4}),?\s+(?:at\s+)?(\d{1,2}):(\d{2})(?:\s*([AaPp])\.?\s*[Mm]\.?)?/.exec(
      label,
    )
  if (!m) return undefined
  const month = MONTHS.indexOf(m[1] ?? '') + 1
  if (month === 0) return undefined
  let hour = Number(m[4])
  if (m[6] !== undefined) hour = (hour % 12) + (m[6].toUpperCase() === 'P' ? 12 : 0)
  return `${Number(m[3])}-${month}-${Number(m[2])} ${hour}:${m[5]}`
}

interface Raw {
  b?: string
  txt?: string
  a11y?: string
  c?: Raw[]
}

/**
 * The label of a photo or a video in the picker: "Photo taken on <date>", "Video taken on <date>
 * with duration <time>" (Android's photo picker, in English).
 */
const TAKEN_ON = /^(?:Photo|Video|GIF|Motion photo) taken on /i

/** The picker's photo and video labels on screen, in grid order: top to bottom, left to right. */
export function pickerLabels(payload: string): string[] {
  const data = JSON.parse(payload) as { elements?: Raw | Raw[] }
  const found: { label: string; x: number; y: number }[] = []
  const walk = (n: Raw) => {
    const label = [n.a11y, n.txt].find((t) => t !== undefined && TAKEN_ON.test(t))
    if (label !== undefined) {
      const [x = 0, y = 0] = parseBounds(n.b) ?? []
      found.push({ label, x, y })
    }
    for (const c of n.c ?? []) walk(c)
  }
  for (const e of [data.elements ?? []].flat()) walk(e)
  return found.sort((a, b) => a.y - b.y || a.x - b.x).map((f) => f.label)
}

/** `behind` when the screen has no picker labels: not the English photo picker, or not open. */
export const NO_LABELS = 'the screen shows no photos labeled "Photo taken on …"'

/**
 * Why the picker does not show the photo named `name` as its newest yet, or undefined when it
 * does. `photos`: the library's photos from that photo's minute on. `labels`: the picker's.
 */
export function behind(
  labels: string[],
  photos: LibraryPhoto[],
  name: string,
  timeZone: string,
): string | undefined {
  const added = photos.find((p) => p.name === name)
  if (!added) return `the photo library does not have the new photo (${name})`
  const newest = photos.reduce((a, b) => (b.ms > a.ms || (b.ms === a.ms && b.id > a.id) ? b : a))
  if (newest !== added)
    return `the photo library has a photo newer than the one Trazo added (${newest.name}), and the picker takes the newest`
  const minute = minuteOf(added.ms, timeZone)
  const want = photos.filter((p) => minuteOf(p.ms, timeZone) === minute).length
  const first = labels[0]
  if (first === undefined) return NO_LABELS
  if (labelMinute(first) !== minute) return `the picker's newest photo reads "${first}"`
  const got = labels.filter((l) => labelMinute(l) === minute).length
  if (got !== want)
    return `the picker shows ${got} photos taken at that minute, and the library has ${want}`
  return undefined
}

/** A name `content query` can take in a quoted `where`, unescaped. */
const SAFE = /^[\w.() -]+$/

type Shell = (command: string) => Promise<string>

/**
 * Where a file Trazo put on an Android device is: Maestro's driver adds an `addMedia` photo to the
 * library's images, which keep it in Pictures, and a video to its videos, in Movies (Maestro 2.13's
 * driver inserts through `MediaStore.Images` or `MediaStore.Video`, with no folder of its own); the
 * provider pushes any other file for the Files picker to Download. Each folder's files are a table
 * of the media library.
 */
export type Folder = 'Pictures' | 'Movies' | 'Download'
const TABLE: Record<Folder, string> = {
  Pictures: 'images/media',
  Movies: 'video/media',
  Download: 'downloads',
}
const LIBRARY: Record<Folder, string> = {
  Pictures: 'photo library',
  Movies: 'photo library',
  Download: 'media library',
}

/** Where `addMedia` puts a file: a video (`.mp4`, the one video it takes) in Movies, a photo in Pictures. */
export const mediaFolder = (name: string): 'Pictures' | 'Movies' =>
  /\.mp4$/i.test(name) ? 'Movies' : 'Pictures'

/** The library's photos or videos (by `folder`'s table) that match a `where` clause. */
const query = (shell: Shell, where: string, folder: 'Pictures' | 'Movies' = 'Pictures') =>
  shell(
    `content query --uri content://media/external/${TABLE[folder]} --projection _id:_display_name:datetaken:date_modified --where "${where}"`,
  ).then(parseRows)

/** The scan adds the file to the library now. */
const scan = (shell: Shell, folder: Folder, name: string) =>
  shell(
    `content call --uri content://media --method scan_file --arg "$(realpath '/sdcard/${folder}/${name}')"`,
  ).catch(() => '')

/** Whether the library's table for `folder` has a file named `name`. */
async function listed(shell: Shell, folder: Folder, name: string): Promise<boolean> {
  const out = await shell(
    `content query --uri content://media/external/${TABLE[folder]} --projection _id:_display_name --where "_display_name='${name}'"`,
  )
  return out.split('\n').some((line) => {
    const m = /\b_display_name=(.*?)(?:, \w+=.*)?\s*$/.exec(line)
    return m?.[1] === name
  })
}

/**
 * Waits until the media library has the file named `name` in `folder`, having it scanned while it
 * lacks it: the Files picker's Recent lists the library's files. A pushed file (Download) is
 * scanned first, since nothing else adds it; an `addMedia` photo (Pictures) usually needs no scan.
 * Returns undefined then, or why not after `timeout` ms.
 */
export async function waitForLibrary(opts: {
  name: string
  folder?: Folder
  shell: Shell
  timeout: number
  log?: (line: string) => void
}): Promise<string | undefined> {
  const { name, shell } = opts
  const folder = opts.folder ?? 'Pictures'
  if (!SAFE.test(name)) return undefined // Trazo puts no such name on a device (`safeName`)
  const started = Date.now()
  if (folder === 'Download') await scan(shell, folder, name)
  let scanned = false
  for (;;) {
    if (await listed(shell, folder, name)) {
      if (scanned)
        opts.log?.(
          `picker: the ${LIBRARY[folder]} had not found the new file, so Trazo had it scanned; it was there after ${((Date.now() - started) / 1000).toFixed(1)} s`,
        )
      return undefined
    }
    if (Date.now() - started > opts.timeout)
      return `the ${LIBRARY[folder]} does not have the new file (${name})`
    await scan(shell, folder, name)
    scanned = true
    await new Promise((r) => setTimeout(r, 500))
  }
}

/**
 * The device shell command that removes a file Trazo put in `folder`: its media library row, then
 * the file. One string, for `adb shell`, which joins its arguments into one: the `where` clause
 * stays one quoted argument. Undefined for a name Trazo never puts on a device (`safeName`),
 * which is never removed.
 *
 * The row is found by its path (`_data`), not its name: a copy keeps its file's own name, so the app
 * can save a file by that name during the run in another folder (a folder inside Download,
 * Documents), and a delete by `_display_name` would take the app's row too. The path holds only
 * Trazo's copy: it was free when Trazo put the file there (`takenCommand`). It is written as the
 * scan writes it, the `realpath` of `/sdcard/…` (on an emulator `/storage/emulated/0/…`). Not by the
 * `_id`: no wait keeps it (they read rows by name), an `addMedia` photo no step waits for is never
 * read at all, and the path needs nothing kept from `place` to `stop`.
 */
export function removeCommand(folder: Folder, name: string): string | undefined {
  if (!SAFE.test(name)) return undefined
  const path = `/sdcard/${folder}/${name}`
  return `content delete --uri content://media/external/${TABLE[folder]} --where "_data='$(realpath '${path}')'"; rm -f '${path}'`
}

/** Whether Trazo may put a file named `name` on a device: removed at `stop` and queried by name. */
export const safeName = (name: string) => SAFE.test(name)

/**
 * The device shell command that tells whether a file named `name` may go in `folder` under its own
 * name: whether the folder has a file by that name, and whether the media library has one anywhere
 * (the Files picker's Recent lists the whole library, and picks by the name). Both ignore case, as
 * Maestro's text match does: `LIKE` ignores it for ASCII, and a `_` in the name matches any
 * character, which only finds more. Read the answer with `nameFree`. Undefined for an unsafe name.
 */
export function takenCommand(folder: Folder, name: string): string | undefined {
  if (!SAFE.test(name)) return undefined
  return `[ -e '/sdcard/${folder}/${name}' ] && echo 'on disk'; content query --uri content://media/external/file --projection _id --where "_display_name LIKE '${name}'"`
}

/** `takenCommand`'s answer: free only when the library found nothing and the folder has no file. */
export const nameFree = (output: string) => output.trim() === 'No result found.'

/**
 * Waits until the picker, open on screen, shows the photo named `name` as its newest. Returns
 * undefined then, or why not after `timeout` ms. `shell` runs a command on the device; `log`
 * hears, once the picker shows the photo, if it was late.
 */
export async function waitForPhoto(opts: {
  name: string
  shell: Shell
  inspect: () => Promise<string>
  timeout: number
  log?: (line: string) => void
}): Promise<string | undefined> {
  const { name, shell, inspect } = opts
  const started = Date.now()
  let scanned = false
  let looks = 0
  if (!SAFE.test(name)) return undefined // Trazo puts no such name on a device (`safeName`)
  const timeZone = await zoneOf(shell)
  const folder = mediaFolder(name)
  const until = Date.now() + opts.timeout
  let why: string | undefined
  for (;;) {
    let [added] = await query(shell, `_display_name='${name}'`, folder)
    if (!added) {
      await scan(shell, folder, name)
      scanned = true
      ;[added] = await query(shell, `_display_name='${name}'`, folder)
    }
    if (added) {
      // Brings the picker's copy of the library up to date; the open picker shows it as it changes.
      await shell('content call --uri content://media --method sync_providers').catch(() => '')
      const from = Math.floor(added.ms / 60_000) * 60_000
      // The picker shows photos and videos together, newest first: both count.
      const since = `(datetaken >= ${from}) OR (datetaken IS NULL AND date_modified >= ${from / 1000})`
      const photos = [
        ...(await query(shell, since, 'Pictures')),
        ...(await query(shell, since, 'Movies')),
      ]
      why = behind(pickerLabels(await inspect()), photos, name, timeZone)
      looks++
    } else why = `the photo library does not have the new photo (${name})`
    if (why === undefined && (scanned || looks > 1))
      opts.log?.(
        `picker: the new photo showed after ${((Date.now() - started) / 1000).toFixed(1)} s${scanned ? '; the photo library had not found it, so Trazo had it scanned' : ''}`,
      )
    if (why === undefined || Date.now() > until) return why
    await new Promise((r) => setTimeout(r, 500))
  }
}

/** The device's time zone, which the picker's labels are in; its UTC offset if Node lacks the name. */
async function zoneOf(shell: Shell): Promise<string> {
  const name = (await shell('getprop persist.sys.timezone').catch(() => '')).trim()
  if (name && validZone(name)) return name
  const offset = (await shell('date +%z').catch(() => '')).trim()
  const m = /^([+-])(\d{2})(\d{2})$/.exec(offset)
  return m ? `${m[1]}${m[2]}:${m[3]}` : 'UTC'
}

function validZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}
