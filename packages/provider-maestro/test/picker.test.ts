import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  behind,
  labelMinute,
  mediaFolder,
  minuteOf,
  NO_LABELS,
  nameFree,
  parseRows,
  pickerLabels,
  removeCommand,
  takenCommand,
  waitForLibrary,
  waitForPhoto,
} from '../src/picker.ts'

const ZONE = 'America/La_Paz' // UTC-4, no daylight saving
// 2026-12-08 20:45:11 in La Paz.
const AT = Date.UTC(2026, 11, 9, 0, 45, 11)
const sec = (ms: number) => Math.floor(ms / 1000)

const rows = (...r: [number, string, number | null, number][]) =>
  r
    .map(
      ([id, name, taken, modified], i) =>
        `Row: ${i} _id=${id}, _display_name=${name}, datetaken=${taken ?? 'NULL'}, date_modified=${modified}`,
    )
    .join('\n')

/** An `inspect_screen` answer with the picker's photos at these labels, one row of three. */
const screen = (...labels: string[]) =>
  JSON.stringify({
    ui_schema: { platform: 'android' },
    elements: {
      c: [
        { txt: 'Photos' },
        {
          // Listed out of order on purpose: the grid order comes from the bounds.
          c: labels
            .map((a11y, i) => ({
              a11y,
              b: `[${(i % 3) * 361},${1292 + Math.floor(i / 3) * 361}][${(i % 3) * 361 + 358},${1650 + Math.floor(i / 3) * 361}]`,
            }))
            .reverse(),
        },
      ],
    },
  })

test('library rows: the date taken, else the file date; names may have commas', () => {
  const photos = parseRows(
    `${rows([61, 'a.png', null, 1796777104], [62, 'b, c (1).png', 1797000000000, 1796777111])}\nNo result found.`,
  )
  assert.deepEqual(photos, [
    { id: 61, name: 'a.png', ms: 1796777104000 },
    { id: 62, name: 'b, c (1).png', ms: 1797000000000 },
  ])
})

test('a time and a picker label give the same minute, in 12 or 24 hours and with odd spaces', () => {
  assert.equal(minuteOf(AT, ZONE), '2026-12-8 20:45')
  assert.equal(labelMinute('Photo taken on Dec 8, 2026 8:45 PM'), '2026-12-8 20:45')
  assert.equal(labelMinute('Photo taken on Dec 8, 2026, 8:45 PM'), '2026-12-8 20:45')
  assert.equal(labelMinute('Photo taken on Dec 8, 2026 20:45'), '2026-12-8 20:45')
  assert.equal(labelMinute('Photo taken on Dec 8, 2026 12:05 AM'), '2026-12-8 0:05')
  assert.equal(minuteOf(Date.UTC(2026, 11, 9, 4, 5), ZONE), '2026-12-9 0:05')
  assert.equal(labelMinute('Foto hecha el 8 dic 2026'), undefined)
})

test('picker labels come in grid order, from the bounds', () => {
  const labels = ['Photo taken on Dec 8, 2026 8:45 PM', 'Photo taken on Dec 8, 2026 8:42 PM']
  assert.deepEqual(pickerLabels(screen(...labels, 'Photo taken on Dec 8, 2026 8:40 PM')), [
    ...labels,
    'Photo taken on Dec 8, 2026 8:40 PM',
  ])
})

test('the picker is in step when its newest photos are the library newest minute, all of them', () => {
  const added = { id: 62, name: 'new.png', ms: AT }
  const sameMinute = { id: 61, name: 'old.png', ms: AT - 7000 }
  const l = (hm: string) => `Photo taken on Dec 8, 2026 ${hm} PM`
  // In step: both photos of 8:45 shown first.
  assert.equal(
    behind([l('8:45'), l('8:45'), l('8:42')], [sameMinute, added], 'new.png', ZONE),
    undefined,
  )
  // The picker has not caught up: its newest is an older minute.
  assert.match(
    behind([l('8:42')], [added], 'new.png', ZONE) ?? '',
    /newest photo reads ".*8:42 PM"/,
  )
  // The same minute, but one photo short: the new one is not there yet.
  assert.match(
    behind([l('8:45'), l('8:42')], [sameMinute, added], 'new.png', ZONE) ?? '',
    /shows 1 photos taken at that minute, and the library has 2/,
  )
  // Not the picker, or not open.
  assert.equal(behind([], [added], 'new.png', ZONE), NO_LABELS)
  // A newer photo would be the one picked.
  const future = { id: 70, name: 'later.jpg', ms: AT + 3_600_000 }
  assert.match(behind([l('9:45')], [added, future], 'new.png', ZONE) ?? '', /newer .*later\.jpg/)
  assert.match(
    behind([l('8:45')], [sameMinute], 'new.png', ZONE) ?? '',
    /does not have the new photo/,
  )
})

test('the wait polls until the picker catches up, and gives up with the reason', async () => {
  const commands: string[] = []
  const library = rows([62, 'new.png', null, sec(AT)])
  const shell = async (c: string) => {
    commands.push(c)
    if (c.startsWith('getprop')) return `${ZONE}\n`
    // The library's videos: none.
    if (c.includes('external/video/media')) return 'No result found.'
    return library
  }
  let looks = 0
  const inspect = async () =>
    ++looks < 3
      ? screen('Photo taken on Dec 8, 2026 8:42 PM')
      : screen('Photo taken on Dec 8, 2026 8:45 PM')
  assert.equal(await waitForPhoto({ name: 'new.png', shell, inspect, timeout: 5000 }), undefined)
  assert.equal(looks, 3)
  // Each look first asks the media provider to sync the picker.
  assert.equal(commands.filter((c) => c.includes('--method sync_providers')).length, 3)
  // The photo was in the library already: no scan.
  assert.ok(!commands.some((c) => c.includes('scan_file')))
  assert.ok(commands.some((c) => c.includes(`--where "_display_name='new.png'"`)))
  // From the start of the photo's minute.
  const from = Math.floor(AT / 60_000) * 60_000
  assert.ok(commands.some((c) => c.includes(`date_modified >= ${from / 1000}`)))

  const stuck = async () => screen('Photo taken on Dec 8, 2026 8:42 PM')
  const why = await waitForPhoto({ name: 'new.png', shell, inspect: stuck, timeout: 600 })
  assert.match(why ?? '', /newest photo reads/)
  // A photo the library has not found yet: the file is scanned, then it is there.
  let scanned = false
  const late = async (c: string) => {
    if (c.startsWith('getprop')) return ZONE
    if (c.includes('scan_file')) {
      assert.match(c, /--arg "\$\(realpath '\/sdcard\/Pictures\/new\.png'\)"/)
      scanned = true
      return 'Result: Bundle[{}]'
    }
    if (c.includes('external/video/media')) return 'No result found.'
    return c.includes('content query') && !scanned ? 'No result found.' : library
  }
  const ok = async () => screen('Photo taken on Dec 8, 2026 8:45 PM')
  const said: string[] = []
  const log = (l: string) => said.push(l)
  assert.equal(
    await waitForPhoto({ name: 'new.png', shell: late, inspect: ok, timeout: 600, log }),
    undefined,
  )
  assert.ok(scanned)
  assert.match(said.join('\n'), /^picker: the new photo showed after [\d.]+ s; the photo library/)

  // A name Trazo did not make is not checked.
  assert.equal(
    await waitForPhoto({ name: "it's.png", shell, inspect: stuck, timeout: 600 }),
    undefined,
  )
})

// Silent if wrong: a video handed to the photo picker waited 15 s for a row in the images table that
// never comes (Android run 20261212-173253-tb5n, chat-video), and its file was left on the device.
test('a video goes to the library videos: the wait reads them and the picker label "Video taken on"', async () => {
  assert.equal(mediaFolder('clip.mp4'), 'Movies')
  assert.equal(mediaFolder('CLIP.MP4'), 'Movies')
  assert.equal(mediaFolder('photo.jpg'), 'Pictures')
  // The video is in the videos table only; an older photo of the same minute is in the images one.
  const videos = rows([63, 'clip.mp4', AT, sec(AT)])
  const images = rows([61, 'old.png', AT - 7000, sec(AT)])
  const asked: string[] = []
  const shell = async (c: string) => {
    asked.push(c)
    if (c.startsWith('getprop')) return ZONE
    if (c.includes('external/video/media')) return videos
    if (c.includes('external/images/media'))
      return c.includes("'clip.mp4'") ? 'No result found.' : images
    return ''
  }
  const both = async () =>
    screen(
      'Video taken on Dec 8, 2026 8:45 PM with duration 0:05',
      'Photo taken on Dec 8, 2026 8:45 PM',
    )
  assert.equal(
    await waitForPhoto({ name: 'clip.mp4', shell, inspect: both, timeout: 600 }),
    undefined,
  )
  assert.ok(!asked.some((c) => c.includes('scan_file')), asked.join('\n'))
  // The photo of that minute counts too: the picker shows both.
  const oneOnly = async () => screen('Video taken on Dec 8, 2026 8:45 PM with duration 0:05')
  assert.match(
    (await waitForPhoto({ name: 'clip.mp4', shell, inspect: oneOnly, timeout: 600 })) ?? '',
    /shows 1 photos taken at that minute, and the library has 2/,
  )
  // A video the library has not found yet is scanned where addMedia puts it: Movies.
  const scans: string[] = []
  const late = async (c: string) => {
    if (c.startsWith('getprop')) return ZONE
    if (c.includes('scan_file')) {
      scans.push(c)
      return 'Result: Bundle[{}]'
    }
    if (c.includes('external/video/media')) return scans.length > 0 ? videos : 'No result found.'
    return 'No result found.'
  }
  const video = async () => screen('Video taken on Dec 8, 2026 8:45 PM with duration 0:05')
  assert.equal(
    await waitForPhoto({ name: 'clip.mp4', shell: late, inspect: video, timeout: 600 }),
    undefined,
  )
  assert.match(scans[0] ?? '', /realpath '\/sdcard\/Movies\/clip\.mp4'/)
  // At stop, the video and its row in the videos table.
  assert.equal(
    removeCommand('Movies', 'clip.mp4'),
    `content delete --uri content://media/external/video/media --where "_data='$(realpath '/sdcard/Movies/clip.mp4')'"; rm -f '/sdcard/Movies/clip.mp4'`,
  )
})

test('for the Files picker the wait is for the library only: scanned until it has the file', async () => {
  const library = rows([62, 'new.png', null, sec(AT)])
  // In the library already: one query, no scan.
  const asked: string[] = []
  const has = async (c: string) => {
    asked.push(c)
    return library
  }
  assert.equal(await waitForLibrary({ name: 'new.png', shell: has, timeout: 600 }), undefined)
  assert.deepEqual(asked.length, 1)
  assert.ok(asked[0]?.includes(`--where "_display_name='new.png'"`))
  // Not yet: scanned, then found, and said.
  let scans = 0
  const late = async (c: string) => {
    if (c.includes('scan_file')) {
      assert.match(c, /--arg "\$\(realpath '\/sdcard\/Pictures\/new\.png'\)"/)
      scans++
      return 'Result: Bundle[{}]'
    }
    return scans === 0 ? 'No result found.' : library
  }
  const said: string[] = []
  const found = await waitForLibrary({
    name: 'new.png',
    shell: late,
    timeout: 5000,
    log: (l) => said.push(l),
  })
  assert.equal(found, undefined)
  assert.equal(scans, 1)
  assert.match(said.join('\n'), /had it scanned/)
  // Never: gives up with the reason.
  const never = async () => 'No result found.'
  assert.match(
    (await waitForLibrary({ name: 'new.png', shell: never, timeout: 600 })) ?? '',
    /photo library does not have the new file \(new\.png\)/,
  )
})

// Silent if wrong: a name taken on the device would be pushed over, picked twice in Recent, and
// removed at `stop`.
test('a file keeps its own name only when the device answers that it has none by that name', () => {
  assert.equal(
    takenCommand('Download', 'proof (2).pdf'),
    `[ -e '/sdcard/Download/proof (2).pdf' ] && echo 'on disk'; content query --uri content://media/external/file --projection _id --where "_display_name LIKE 'proof (2).pdf'"`,
  )
  assert.equal(takenCommand('Download', "it's.pdf"), undefined)
  assert.equal(takenCommand('Pictures', 'año.png'), undefined)
  assert.ok(nameFree('No result found.\n'))
  assert.ok(!nameFree('on disk\nNo result found.\n'))
  assert.ok(!nameFree('Row: 0 _id=31\n'))
  assert.ok(!nameFree('Error while accessing provider:media\n'))
  assert.ok(!nameFree(''))
})

// Silent if wrong: a file of the app's by the same name, saved elsewhere during the run, would lose
// its media row at `stop`.
test("`stop` removes Trazo's copy by its path, never every row by its name", () => {
  assert.equal(
    removeCommand('Download', 'proof (2).pdf'),
    `content delete --uri content://media/external/downloads --where "_data='$(realpath '/sdcard/Download/proof (2).pdf')'"; rm -f '/sdcard/Download/proof (2).pdf'`,
  )
  assert.equal(
    removeCommand('Pictures', 'photo.png'),
    `content delete --uri content://media/external/images/media --where "_data='$(realpath '/sdcard/Pictures/photo.png')'"; rm -f '/sdcard/Pictures/photo.png'`,
  )
  assert.ok(!removeCommand('Download', 'proof.pdf')?.includes('_display_name'))
  assert.equal(removeCommand('Download', "it's.pdf"), undefined)
})
