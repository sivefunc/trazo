// The device itself, outside Maestro: is it there, its profile name, its prep (spec 6.4: a frozen
// status bar; on Android, no error dialogs and an English photo picker; with `animations: off`,
// animations turned down; a flow's `fontScale`, its system text size), and screenshots. Only the
// device named by `--device` is ever touched, and `restore` puts back every setting `prepare` changed.
// While they are changed, the values from before are also in a file (`leftFile`), so that the next
// session puts them back when a run could not (a cut `stop`, a second Ctrl-C, a `kill -9`).

import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { PhonePlatform } from './compile.ts'

const exec = promisify(execFile)
const BUFFER = 64 * 1024 * 1024

/** Runs a program on this machine (`xcrun`, `adb`) and returns what it printed. */
export async function out(cmd: string, args: string[], timeout = 60_000): Promise<string> {
  const { stdout } = await exec(cmd, args, { timeout, maxBuffer: BUFFER })
  return stdout
}

/** Runs a command in the Android device's shell and returns what it printed. */
export function adbShell(device: string, command: string): Promise<string> {
  return out('adb', ['-s', device, 'shell', command])
}

/** Copies a file from this machine to a path on the Android device. */
export async function adbPush(device: string, from: string, to: string): Promise<void> {
  await out('adb', ['-s', device, 'push', from, to])
}

const kebab = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

interface SimDevice {
  udid: string
  state: string
  deviceTypeIdentifier?: string
  name: string
}

async function simulator(udid: string): Promise<SimDevice | undefined> {
  const list = JSON.parse(await out('xcrun', ['simctl', 'list', 'devices', '--json'])) as {
    devices: Record<string, SimDevice[]>
  }
  return Object.values(list.devices)
    .flat()
    .find((d) => d.udid === udid)
}

/**
 * An Android device is an emulator when `getprop ro.boot.qemu; getprop ro.kernel.qemu` prints 1
 * on one of its two lines (newer images set the first, older ones the second), or when adb names
 * it `emulator-<port>`.
 */
export function isEmulator(serial: string, qemu: string): boolean {
  return /^1$/m.test(qemu) || serial.startsWith('emulator-')
}

/**
 * Checks the device is there and running, and returns its profile name. With `physical:
 * 'refuse'` (the config's `devices:`), an Android device that is not an emulator is refused: a
 * physical phone on adb may be someone else's. iOS runs on simulators only in any case.
 */
export async function checkDevice(
  platform: PhonePlatform,
  device: string,
  physical: 'allow' | 'refuse' = 'allow',
): Promise<string> {
  if (platform === 'ios') {
    const sim = await simulator(device).catch(() => undefined)
    if (!sim) throw new Error(`No iOS simulator has the udid ${device}.`)
    if (sim.state !== 'Booted') throw new Error(`The simulator ${device} is not booted.`)
    // "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro" -> "ios-iphone-17-pro"
    const type = sim.deviceTypeIdentifier?.split('.').pop() ?? sim.name
    return `ios-${kebab(type)}`
  }
  const state = await out('adb', ['-s', device, 'get-state']).catch(() => '')
  if (state.trim() !== 'device') throw new Error(`No Android device ${device} is ready on adb.`)
  if (physical === 'refuse') {
    const qemu = await out('adb', [
      '-s',
      device,
      'shell',
      'getprop ro.boot.qemu; getprop ro.kernel.qemu',
    ])
    if (!isEmulator(device, qemu))
      throw new Error(
        `${device} is a physical device, and the config says \`devices: { physical: refuse }\`.`,
      )
  }
  const model = await out('adb', ['-s', device, 'shell', 'getprop', 'ro.product.model'])
  return `android-${kebab(model.trim())}`
}

const demo = (device: string, command: string, extra: string[] = []) => [
  '-s',
  device,
  'shell',
  'am',
  'broadcast',
  '-a',
  'com.android.systemui.demo',
  '-e',
  'command',
  command,
  ...extra,
]

/**
 * Hides a part of Android's status bar (`none` shows it all again). On API 36 demo mode's
 * `notifications … visible false` leaves the notification icons in the bar. An Android without this
 * command keeps its icons: no reason to fail the prep, or to keep the rest from being put back.
 */
const statusBarHide = (device: string, part: 'notification-icons' | 'none') =>
  out('adb', ['-s', device, 'shell', 'cmd', 'statusbar', 'send-disable-flag', part]).catch(() => '')

/**
 * Android global settings `prepare` sets to 1, and why:
 * - `sysui_demo_allowed`: demo mode, for the frozen status bar;
 * - `hide_error_dialogs`: no "System UI isn't responding" or "app keeps stopping" dialog over
 *   the app; one broke a real run. A crash still fails the step that meets it.
 */
const ANDROID_SETTINGS = ['sysui_demo_allowed', 'hide_error_dialogs'] as const

/**
 * Android global settings `prepare` sets to 0 with `animations: off` (speed spec 3.3): the
 * window, transition and animator scales, which Android's own test tooling turns off.
 */
const ANIMATION_SCALES = [
  'window_animation_scale',
  'transition_animation_scale',
  'animator_duration_scale',
] as const

/**
 * The apps that show Android's system photo picker (which one depends on the Android version).
 * `upload` finds the picker's photos and its "Done" button by their English labels, so `prepare`
 * sets the language of these apps alone to English, through Android's per-app languages (Android
 * 13 and later). The device's language, and the app under test's, stay as they are.
 */
export const PICKER_APPS = [
  'com.google.android.photopicker',
  'com.google.android.providers.media.module',
  'com.android.providers.media.module',
] as const

/**
 * The iOS keyboard preference `prepare` turns off. A window that shows the simulator (Simulator,
 * or Xcode's device window) connects the Mac's keyboard to it as a hardware keyboard, and iOS then
 * shrinks its own keyboard to the bar above it, and keeps doing so after the window closes and
 * the simulator restarts. A field then keeps its focus after a tap elsewhere, which on a phone
 * would close the keyboard, so what an app does when a field is left never happens (2026-12-10: a
 * phone number was never checked, and each flow that typed it waited out its timeout). Off, iOS
 * shows its keyboard whatever keyboard is connected.
 */
const IOS_KEYBOARD_MINIMIZATION = ['com.apple.keyboard.preferences', 'AutomaticMinimizationEnabled']

/**
 * The iOS preferences `prepare` writes inside the simulator, by the `Saved` key that keeps what
 * they were, with the value it writes. Reduce Motion only with `animations: off` (speed spec
 * 3.3): apps and libraries that follow it shorten or drop their motion.
 */
const IOS_DEFAULTS = {
  keyboardMinimization: { key: IOS_KEYBOARD_MINIMIZATION, value: 'NO' },
  reduceMotion: { key: ['com.apple.Accessibility', 'ReduceMotionEnabled'], value: 'YES' },
} as const

type AndroidSetting = (typeof ANDROID_SETTINGS)[number] | (typeof ANIMATION_SCALES)[number]

/** What `prepare` found before it changed a setting (null: it was not set), to put back. */
export type Saved = Partial<Record<AndroidSetting, string | null>> & {
  /** Each picker app's own languages before `prepare` ('': none, it follows the device's). */
  pickerLocales?: Record<string, string>
  /** Android's system `font_scale` before a flow's `fontScale` (null: not set), as `settings get` printed it. */
  fontScale?: string | null
  /** The iOS content size category before a flow's `fontScale`, as `simctl ui … content_size` printed it. */
  contentSize?: string
} & Partial<Record<keyof typeof IOS_DEFAULTS, string | null>> // as `defaults read` printed it ('1' or '0')

/** `simctl spawn <udid> defaults …`: the defaults inside the simulator, not the Mac's. */
const simDefaults = (udid: string, args: string[]) => ['simctl', 'spawn', udid, 'defaults', ...args]

/**
 * An app's own languages from `cmd locale get-app-locales` ("… are [es-ES,en-US]"); undefined
 * when the app is not installed or the device has no per-app languages (Android 12 or older).
 */
export function appLocalesOf(output: string): string | undefined {
  return /\bare \[([^\]]*)\]\s*$/.exec(output.trim())?.[1]?.replace(/\s+/g, '')
}

/**
 * The file that keeps a device's settings from before the prep while the prep has them changed,
 * under `dir` (the store): `devices/<platform>-<device>.json`.
 */
export function leftFile(dir: string, platform: PhonePlatform, device: string): string {
  return join(dir, 'devices', `${platform}-${device.replace(/[^A-Za-z0-9._-]/g, '_')}.json`)
}

/**
 * The file that lists what a session put on a device (the `addMedia` photos and the Files picker's
 * files) until its `stop` removes them, under `dir` (the store): `devices/<platform>-<device>.files.json`.
 * A run cut before `stop` leaves it, and the next session on the device removes what it lists.
 */
export function filesFile(dir: string, platform: PhonePlatform, device: string): string {
  return join(dir, 'devices', `${platform}-${device.replace(/[^A-Za-z0-9._-]/g, '_')}.files.json`)
}

/** Writes `saved` to `file` whole (a temp file, then a rename), so a cut run never leaves half of it. */
function writeLeft(file: string, saved: Saved): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(`${file}.tmp`, `${JSON.stringify(saved)}\n`)
  renameSync(`${file}.tmp`, file)
}

/**
 * At a session's start, before its prep: when `file` is there, a run that did not end left the
 * device's settings changed. They are put back from it and the file goes. When they cannot be put
 * back, the file stays and its values go into `saved`, so this prep keeps them as the values from
 * before and this run's `restore` puts them back. Returns the run log's line, or undefined when
 * there was no file.
 */
export async function putBackLeft(
  platform: PhonePlatform,
  device: string,
  file: string,
  saved: Saved,
): Promise<string | undefined> {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
  let was: Saved
  try {
    was = JSON.parse(text) as Saved
  } catch {
    rmSync(file, { force: true })
    return `${file}, left by a run that did not end, could not be read; removed, and the device is prepared as it is`
  }
  try {
    await restore(platform, device, was, file)
  } catch (e) {
    Object.assign(saved, was)
    return `a run that did not end left the device's settings changed (${file}), and they could not be put back now (${String(e).split('\n')[0]}); this run puts them back at its end`
  }
  return `a run that did not end left the device's settings changed; put back from ${file} before this run`
}

/**
 * Writes an iOS preference inside the simulator, its earlier value in `saved` (and `keep` it) the
 * first time. `defaults read` fails when the key is not set ("does not exist"): then restore
 * deletes it. Any other failure records nothing, so restore leaves the key alone and the next
 * prep (after a relaunch) reads it again.
 */
async function writeDefault(
  device: string,
  saved: Saved,
  keep: () => void,
  name: keyof typeof IOS_DEFAULTS,
): Promise<void> {
  const { key, value } = IOS_DEFAULTS[name]
  if (!(name in saved)) {
    const was = await out('xcrun', simDefaults(device, ['read', ...key])).then(
      (now): string | null => now.trim(),
      (e: unknown): string | null | undefined =>
        /does not exist/.test(String((e as { stderr?: unknown }).stderr ?? e)) ? null : undefined,
    )
    if (was !== undefined) {
      saved[name] = was
      keep()
    }
  }
  await out('xcrun', simDefaults(device, ['write', ...key, '-bool', value]))
}

/** Reads an Android global setting into `saved` (and `keep`s it) the first time, then writes `value`. */
async function putGlobal(
  device: string,
  saved: Saved,
  keep: () => void,
  key: AndroidSetting,
  value: string,
): Promise<void> {
  if (!(key in saved)) {
    const now = (await out('adb', ['-s', device, 'shell', 'settings', 'get', 'global', key])).trim()
    saved[key] = now === 'null' || now === '' ? null : now
    keep()
  }
  await out('adb', ['-s', device, 'shell', 'settings', 'put', 'global', key, value])
}

/**
 * Freezes the status bar: 9:41, full battery and signal, no notifications. On Android the mobile
 * signal is hidden, not full: on API 36 demo mode's `mobile show` draws one whose bars keep
 * changing, so the same screen gave another screenshot each time. On Android it also
 * hides error dialogs and sets the photo picker to English. With `quiet` (`animations: off`) it
 * turns the animation scales to 0 on Android and Reduce Motion on on iOS. Each setting's earlier
 * value goes into `saved` before it changes, so `restore` can put it back even when a later
 * command fails. With `file` (`leftFile`), `saved` is also written there before the first change
 * and after each value it gains, for `putBackLeft` when the run cannot restore.
 */
export async function prepare(
  platform: PhonePlatform,
  device: string,
  saved: Saved = {},
  quiet = false,
  file?: string,
): Promise<void> {
  const keep = () => {
    if (file !== undefined) writeLeft(file, saved)
  }
  // Before any change, also the status bar and demo mode, which `restore` undoes with no value.
  keep()
  if (platform === 'ios') {
    await out('xcrun', [
      'simctl',
      'status_bar',
      device,
      'override',
      '--time',
      '9:41',
      '--batteryState',
      'charged',
      '--batteryLevel',
      '100',
      '--cellularBars',
      '4',
      '--wifiBars',
      '3',
    ])
    await writeDefault(device, saved, keep, 'keyboardMinimization')
    if (quiet) await writeDefault(device, saved, keep, 'reduceMotion')
    return
  }
  // Run again (after a relaunch), it changes the settings again but keeps the values from before
  // the first run: those are what `restore` puts back.
  for (const key of ANDROID_SETTINGS) await putGlobal(device, saved, keep, key, '1')
  if (quiet) for (const key of ANIMATION_SCALES) await putGlobal(device, saved, keep, key, '0')
  saved.pickerLocales ??= {}
  for (const app of PICKER_APPS) {
    const was = appLocalesOf(
      await out('adb', ['-s', device, 'shell', 'cmd', 'locale', 'get-app-locales', app]).catch(
        () => '',
      ),
    )
    if (was === undefined) continue
    if (!(app in saved.pickerLocales)) {
      saved.pickerLocales[app] = was
      keep()
    }
    await out('adb', [
      '-s',
      device,
      'shell',
      'cmd',
      'locale',
      'set-app-locales',
      app,
      '--locales',
      'en-US',
    ])
  }
  for (const args of [
    demo(device, 'enter'),
    demo(device, 'clock', ['-e', 'hhmm', '0941']),
    demo(device, 'battery', ['-e', 'level', '100', '-e', 'plugged', 'false']),
    // `fully`: connected to the internet; without it the Wi-Fi icon has an exclamation mark
    demo(device, 'network', ['-e', 'wifi', 'show', '-e', 'level', '4', '-e', 'fully', 'true']),
    demo(device, 'network', ['-e', 'mobile', 'hide']),
    demo(device, 'notifications', ['-e', 'visible', 'false']),
  ])
    await out('adb', args)
  await statusBarHide(device, 'notification-icons')
}

/**
 * iOS's content size categories, smallest first, with their Body text size in points (Apple's
 * Human Interface Guidelines, "Dynamic Type sizes", iOS; `large` is the default, 17 pt). A flow's
 * `fontScale` goes to the category whose Body size over 17 is nearest, the larger on a tie.
 */
export const CONTENT_SIZES = [
  ['extra-small', 14],
  ['small', 15],
  ['medium', 16],
  ['large', 17],
  ['extra-large', 19],
  ['extra-extra-large', 21],
  ['extra-extra-extra-large', 23],
  ['accessibility-medium', 28],
  ['accessibility-large', 33],
  ['accessibility-extra-large', 40],
  ['accessibility-extra-extra-large', 47],
  ['accessibility-extra-extra-extra-large', 53],
] as const

/** iOS's default content size category, what a simulator has until someone changes it. */
const DEFAULT_CONTENT_SIZE = 'large'

/** The iOS content size category nearest a `fontScale`, with the scale it stands for. */
export function contentSizeFor(scale: number): { category: string; scale: number } {
  let best: { category: string; scale: number } = { category: DEFAULT_CONTENT_SIZE, scale: 1 }
  let gap = Number.POSITIVE_INFINITY
  for (const [category, pt] of CONTENT_SIZES) {
    const s = pt / 17
    // Going up the list, a tie (within rounding) takes the larger size.
    if (Math.abs(s - scale) <= gap + 1e-9) {
      gap = Math.abs(s - scale)
      best = { category, scale: s }
    }
  }
  return best
}

/** The commands that set a phone's system text size: `simctl ui` on iOS, `settings put system` on Android. */
export function fontScaleCommand(platform: PhonePlatform, device: string, value: string): string[] {
  return platform === 'ios'
    ? ['xcrun', 'simctl', 'ui', device, 'content_size', value]
    : ['adb', '-s', device, 'shell', 'settings', 'put', 'system', 'font_scale', value]
}

/**
 * Sets the system text size a flow asks for (`fontScale`), or with `scale` undefined puts the device's own back
 * when an earlier flow changed it; nothing when no flow did. The first time, the size from before goes into `saved`
 * (and `file`, as `prepare` keeps its values), so `restore` and the next session put it back. Returns the run log's
 * line, or undefined when it did nothing. On iOS a simulator that answers no size (`unsupported`) fails.
 */
export async function setFontScale(
  platform: PhonePlatform,
  device: string,
  saved: Saved,
  scale: number | undefined,
  file?: string,
): Promise<string | undefined> {
  const run = (args: string[]) => out(args[0] ?? '', args.slice(1))
  const keep = () => {
    if (file !== undefined) writeLeft(file, saved)
  }
  if (platform === 'ios') {
    if (scale === undefined) {
      if (!('contentSize' in saved)) return undefined
      const was = saved.contentSize ?? DEFAULT_CONTENT_SIZE
      await run(fontScaleCommand(platform, device, was))
      return `text size back to the device's own: iOS content size ${was}`
    }
    if (!('contentSize' in saved)) {
      const now = (await out('xcrun', ['simctl', 'ui', device, 'content_size'])).trim()
      if (now === 'unsupported')
        throw new Error(
          `The simulator ${device} has no text size setting (\`simctl ui content_size\` answers unsupported), so \`fontScale\` cannot be set.`,
        )
      // `unknown`: what it had cannot be read, so `restore` sets iOS's default.
      saved.contentSize = CONTENT_SIZES.some(([c]) => c === now) ? now : DEFAULT_CONTENT_SIZE
      keep()
    }
    const size = contentSizeFor(scale)
    await run(fontScaleCommand(platform, device, size.category))
    return `fontScale ${scale}: iOS content size ${size.category} (Body ${(size.scale * 17).toFixed(0)} pt, ×${size.scale.toFixed(2)})`
  }
  if (scale === undefined) {
    if (!('fontScale' in saved)) return undefined
    const was = saved.fontScale ?? null
    await run(
      was === null
        ? ['adb', '-s', device, 'shell', 'settings', 'delete', 'system', 'font_scale']
        : fontScaleCommand(platform, device, was),
    )
    return `text size back to the device's own: Android font_scale ${was ?? 'unset'}`
  }
  if (!('fontScale' in saved)) {
    const now = (
      await out('adb', ['-s', device, 'shell', 'settings', 'get', 'system', 'font_scale'])
    ).trim()
    saved.fontScale = now === 'null' || now === '' ? null : now
    keep()
  }
  await run(fontScaleCommand(platform, device, String(scale)))
  return `fontScale ${scale}: Android font_scale ${scale}`
}

/**
 * Whether the iOS simulator's status bar still shows the frozen 9:41, read from
 * `simctl status_bar <udid> list` (the element tree reads the live clock, spec 6.6).
 */
export async function iosStatusBarHolds(udid: string): Promise<boolean> {
  return /\b9:41\b/.test(await out('xcrun', ['simctl', 'status_bar', udid, 'list']))
}

/**
 * Undoes `prepare`: the status bar, and each setting back to what `saved` holds. With `file`, it
 * goes once everything was put back; when something failed it stays, for the next session.
 */
export async function restore(
  platform: PhonePlatform,
  device: string,
  saved: Saved = {},
  file?: string,
): Promise<void> {
  const errors: string[] = []
  const end = () => {
    if (errors.length > 0) throw new Error(errors.join('; '))
    if (file !== undefined) rmSync(file, { force: true })
  }
  if (platform === 'ios') {
    await out('xcrun', ['simctl', 'status_bar', device, 'clear']).catch((e: unknown) =>
      errors.push(String(e)),
    )
    for (const [name, { key }] of Object.entries(IOS_DEFAULTS)) {
      if (!(name in saved)) continue
      const was = saved[name as keyof typeof IOS_DEFAULTS]
      const args =
        was === null || was === undefined
          ? ['delete', ...key]
          : ['write', ...key, '-bool', was === '0' ? 'NO' : 'YES']
      await out('xcrun', simDefaults(device, args)).catch((e: unknown) => errors.push(String(e)))
    }
    if ('contentSize' in saved)
      await out(
        'xcrun',
        fontScaleCommand('ios', device, saved.contentSize ?? DEFAULT_CONTENT_SIZE).slice(1),
      ).catch((e: unknown) => errors.push(String(e)))
    return end()
  }
  await out('adb', demo(device, 'exit')).catch((e: unknown) => errors.push(String(e)))
  await statusBarHide(device, 'none')
  for (const key of [...ANDROID_SETTINGS, ...ANIMATION_SCALES]) {
    if (!(key in saved)) continue
    const was = saved[key]
    const args =
      was === null || was === undefined
        ? ['-s', device, 'shell', 'settings', 'delete', 'global', key]
        : ['-s', device, 'shell', 'settings', 'put', 'global', key, was]
    await out('adb', args).catch((e: unknown) => errors.push(String(e)))
  }
  if ('fontScale' in saved) {
    const was = saved.fontScale
    const args =
      was === null || was === undefined
        ? ['-s', device, 'shell', 'settings', 'delete', 'system', 'font_scale']
        : fontScaleCommand('android', device, was).slice(1)
    await out('adb', args).catch((e: unknown) => errors.push(String(e)))
  }
  for (const [app, was] of Object.entries(saved.pickerLocales ?? {})) {
    // With no `--locales`, the app goes back to no languages of its own.
    const args = ['-s', device, 'shell', 'cmd', 'locale', 'set-app-locales', app]
    await out('adb', was ? [...args, '--locales', was] : args).catch((e: unknown) =>
      errors.push(String(e)),
    )
  }
  end()
}

/**
 * Maestro's iOS driver is an `xcodebuild test-without-building` of its runner, one per simulator.
 * Maestro stops it when it exits on its own, but when it is stopped in the middle of a call (a
 * run interrupted with Ctrl-C) the driver is left running with no parent. These are the pids of
 * the drivers for this simulator, read from `ps -A -o pid=,command=`.
 */
export function driversFor(ps: string, udid: string): number[] {
  return ps.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line)
    if (!m) return []
    const command = m[2] ?? ''
    const ours =
      /(^|\/)xcodebuild\s/.test(command) &&
      command.includes('maestro-driver-ios') &&
      command.includes(`id=${udid}`)
    return ours ? [Number(m[1])] : []
  })
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Maestro's Android driver: its app and its test app, which hosts the instrumentation. */
const ANDROID_DRIVER = ['dev.mobile.maestro', 'dev.mobile.maestro.test']

/**
 * Stops a Maestro driver left running for this device: on iOS the `xcodebuild` above, on Android
 * the driver's apps on the device (an interrupted run leaves `dev.mobile.maestro` running there).
 * Returns the pids it found.
 */
export async function stopDriver(platform: PhonePlatform, device: string): Promise<number[]> {
  if (platform === 'android') {
    const pids = (
      await out('adb', ['-s', device, 'shell', 'pidof', ...ANDROID_DRIVER]).catch(() => '')
    )
      .split(/\s+/)
      .filter((p) => /^\d+$/.test(p))
      .map(Number)
    if (pids.length > 0) {
      for (const app of ANDROID_DRIVER)
        await out('adb', ['-s', device, 'shell', 'am', 'force-stop', app])
    }
    return pids
  }
  const pids = driversFor(await out('ps', ['-A', '-o', 'pid=,command=']), device)
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {}
  }
  const until = Date.now() + 5000
  while (pids.some(alive) && Date.now() < until) await new Promise((r) => setTimeout(r, 200))
  for (const pid of pids.filter(alive)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
  return pids
}

/**
 * A full-size PNG from the device. Maestro's `take_screenshot` answers a JPEG scaled down to
 * 2000 px, which a pixel diff cannot use.
 */
export async function screenshot(platform: PhonePlatform, device: string): Promise<Uint8Array> {
  if (platform === 'android') {
    const { stdout } = await exec('adb', ['-s', device, 'exec-out', 'screencap', '-p'], {
      encoding: 'buffer',
      timeout: 60_000,
      maxBuffer: BUFFER,
    })
    return new Uint8Array(stdout)
  }
  // `simctl io … screenshot -` writes a file named "-" instead of to stdout, so use a temp file.
  const dir = await mkdtemp(join(tmpdir(), 'trazo-shot-'))
  const file = join(dir, 'screen.png')
  try {
    await exec('xcrun', ['simctl', 'io', device, 'screenshot', '--type=png', file], {
      timeout: 60_000,
    })
    return new Uint8Array(await readFile(file))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Bytes in a file, or in every file under a folder (an iOS `.app` is a folder). */
async function sizeOf(path: string): Promise<number> {
  const info = await stat(path)
  if (!info.isDirectory()) return info.size
  let total = 0
  for (const entry of await readdir(path, { recursive: true, withFileTypes: true }))
    if (entry.isFile()) total += (await stat(join(entry.parentPath, entry.name))).size
  return total
}

/**
 * Installs the target's build (the config's `build:`) on the device, replacing the app there.
 * A missing file fails with its path. Returns the line for the run log.
 */
export async function install(
  platform: PhonePlatform,
  device: string,
  path: string,
): Promise<string> {
  const info = await stat(path).catch(() => undefined)
  if (!info)
    throw new Error(
      `The ${platform} build ${path} does not exist; build it, or fix \`build:\` in the config.`,
    )
  const size = await sizeOf(path)
  // Installing a large build takes a while: up to 5 minutes.
  if (platform === 'ios') await out('xcrun', ['simctl', 'install', device, path], 300_000)
  else await out('adb', ['-s', device, 'install', '-r', path], 300_000)
  return `installed ${basename(path)} (${(size / 1e6).toFixed(1)} MB, modified ${info.mtime.toISOString()})`
}

/** The app group of the Files app's local storage, which the Files picker shows as On My iPhone. */
export const LOCAL_STORAGE_GROUP = 'group.com.apple.FileProvider.LocalStorage'

/**
 * The command that lists the Files app's app groups on a simulator, one `<group>\t<folder>` a line.
 * Asked for the group by name, or for `com.apple.FileProvider.LocalStorage`, simctl fails.
 */
export const filesGroupsCommand = (udid: string) => [
  'simctl',
  'get_app_container',
  udid,
  'com.apple.DocumentsApp',
  'groups',
]

/** The local storage group's folder, from what `filesGroupsCommand` prints. */
export function localStorageOf(output: string): string | undefined {
  for (const line of output.split('\n')) {
    const [group, folder] = line.split('\t')
    if (group?.trim() === LOCAL_STORAGE_GROUP && folder?.trim()) return folder.trim()
  }
  return undefined
}

/** The folder whose files the iOS Files picker shows in On My iPhone, on a simulator. */
export async function onMyIPhone(udid: string): Promise<string> {
  const group = localStorageOf(await out('xcrun', filesGroupsCommand(udid)))
  if (!group)
    throw new Error(
      `The simulator ${udid} has no Files app local storage (${LOCAL_STORAGE_GROUP}).`,
    )
  return join(group, 'File Provider Storage')
}

/** The command that wipes every keychain item on an iOS simulator, not only the app's. */
export const keychainReset = (udid: string) => ['simctl', 'keychain', udid, 'reset']

/** Wipes the simulator's whole keychain (the target's `resetKeychain`). */
export async function resetKeychain(udid: string): Promise<void> {
  await out('xcrun', keychainReset(udid))
}
