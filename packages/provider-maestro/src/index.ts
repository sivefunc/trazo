// The phone provider: iOS and Android through one `maestro mcp` process per session (spec 5,
// approach D). Each step is one or a few `run` calls; the tree comes from `inspect_screen`, the
// screenshot from the device itself.

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { constants, copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  type FlowPermissions,
  type Platform,
  type ResolvedStep,
  type Selector,
  type TargetConfig,
  uploadPath,
} from '@trazo/format'
import {
  type ElementNode,
  findBy,
  type Provider,
  type ProviderInfo,
  type ReplayFile,
  type Session,
  type StartOptions,
  type StepResult,
  textOf,
} from '@trazo/provider-api'
import {
  type Command,
  type CompileContext,
  compileStep,
  DEFAULT_TIMEOUT,
  ERASE_CHARACTERS,
  eraseText,
  flowYaml,
  isPhoto,
  label,
  launchApp,
  OPEN_IN_ANSWER,
  OPEN_IN_QUESTION,
  type Piece,
  type PhonePlatform,
} from './compile.ts'
import { bandChange, bannerBand } from './banner.ts'
import {
  adbPush,
  adbShell,
  checkDevice,
  contentSizeFor,
  filesFile,
  fontScaleCommand,
  install,
  iosStatusBarHolds,
  leftFile,
  onMyIPhone,
  out,
  prepare,
  putBackLeft,
  resetKeychain,
  restore,
  type Saved,
  screenshot,
  setFontScale,
  stopDriver,
} from './device.ts'
import { firstLine, Maestro, maestroBin, maestroVersion, versionSupported } from './mcp.ts'
import { freshCopies } from './media.ts'
import {
  type Folder,
  mediaFolder,
  NO_LABELS,
  nameFree,
  removeCommand,
  safeName,
  takenCommand,
  waitForLibrary,
  waitForPhoto,
} from './picker.ts'
import { DevicePrep } from './prep.ts'
import { replayFlow } from './replay.ts'
import { withAgent } from './agent-session.ts'
import { eraseCount, normalize, showsId, showsText, underKeyboard, writtenIn } from './tree.ts'

export { compileStep, escapeRegExp, flowYaml } from './compile.ts'
export { normalize } from './tree.ts'

export function maestroProvider(): Provider {
  let version: Promise<string> | undefined
  let known: string | undefined
  const getVersion = () => {
    version ??= maestroVersion(maestroBin()).then((v) => {
      known = v
      return v
    })
    return version
  }

  return {
    async info(): Promise<ProviderInfo> {
      return {
        name: 'maestro',
        // Not awaited here: `maestro --version` starts a JVM, and validate only needs the capabilities.
        // `start()` checks the version before any run.
        version: known ?? 'checked when a session starts',
        platforms: ['ios', 'android'],
        // `upload` picks the file in the system photo picker, or in the Files picker (`picker: files`).
        actions: [
          'tap',
          'click',
          'longPress',
          'type',
          'scroll',
          'swipe',
          'back',
          'upload',
          'wait',
          'open',
          'restart',
          'link',
          'notify',
          'tapNotification',
        ],
        selectors: ['text', 'id', 'contains'],
      }
    },

    async missing(platform: Platform) {
      const lacks: string[] = []
      if (platform === 'ios')
        await out('xcrun', ['simctl', 'help']).catch(() =>
          lacks.push(
            'No iOS simulator: it comes with Xcode, on a Mac (App Store, then open it once).',
          ),
        )
      else
        await out('adb', ['version']).catch(() =>
          lacks.push(
            '`adb` is not on the PATH: it comes with Android Studio, in `platform-tools` of the Android SDK.',
          ),
        )
      const maestro = await getVersion().catch(() => undefined)
      if (maestro === undefined)
        lacks.push(
          `Maestro did not answer at ${maestroBin()}: install it (https://docs.maestro.dev), with Java 17 or later, or set MAESTRO_BIN.`,
        )
      else if (!versionSupported(maestro))
        lacks.push(`Maestro ${maestro} is not supported; install a 2.x version from 2.13.0 on.`)
      return lacks
    },

    async start(target: TargetConfig, platform: Platform, opts: StartOptions): Promise<Session> {
      if (platform === 'web') throw new Error('The maestro provider runs on ios and android.')
      if (target.kind !== 'app')
        throw new Error(`The target \`${target.name}\` is not an app; maestro only runs apps.`)
      if (!opts.device)
        throw new Error('Pass --device with a simulator udid or an emulator serial.')
      const appId = platform === 'ios' ? target.ios : target.android
      if (!appId) throw new Error(`The target \`${target.name}\` has no \`${platform}\` app id.`)
      const [lacks] = await this.missing(platform)
      if (lacks) throw new Error(lacks)
      const profile = await checkDevice(platform, opts.device, opts.physical)
      const saved: Saved = {}
      const device = opts.device
      // What a run that did not end left changed on the device goes back first, whatever the
      // profile: a `full` run must not start with the animations a cut `fast` run turned off.
      const left =
        opts.stateDir === undefined ? undefined : leftFile(opts.stateDir, platform, device)
      if (left !== undefined) {
        const line = await putBackLeft(platform, device, left, saved)
        if (line !== undefined) opts.log(line)
      }
      // So do the files a run that did not end left on the device: they would take the names this
      // run's files need, and a numbered copy is not where a step looks for it (a cut run on 13-dic
      // left two photos in Pictures; the next runs could not pick their own).
      const files =
        opts.stateDir === undefined ? undefined : filesFile(opts.stateDir, platform, device)
      if (files !== undefined) {
        const line = await removeLeftFiles(platform, device, files)
        if (line !== undefined) opts.log(line)
      }
      // The build the config names, installed before anything else touches the device.
      const build = target.build?.[platform]
      if (build) opts.log(await install(platform, opts.device, build))
      const keychain = platform === 'ios' && target.resetKeychain === true
      if (keychain)
        opts.log(
          `resetKeychain wipes every keychain item on ${opts.device}, not only the app's, before each flow; use a simulator kept for test runs`,
        )
      // Prepared now, and again after every relaunch (`clearState`) and when the iOS status bar
      // lost its override before a capture (spec 6.4).
      const prep = new DevicePrep({
        prepare: () => prepare(platform, device, saved, opts.speed?.animations === 'off', left),
        ...(platform === 'ios' ? { holds: () => iosStatusBarHolds(device) } : {}),
        log: opts.log,
      })
      await prep.again()
      let maestro: Maestro
      try {
        maestro = await Maestro.open(maestroBin(), opts.device, opts.log)
      } catch (e) {
        await restore(platform, device, saved, left).catch(() => {})
        throw e
      }
      const phone = new PhoneSession(maestro, {
        platform,
        device: opts.device,
        appId,
        target,
        profile,
        log: opts.log,
        saved,
        ...(left === undefined ? {} : { left }),
        ...(files === undefined ? {} : { files }),
        configDir: opts.configDir,
        runDir: opts.runDir,
        keychain,
        prep,
        quick: opts.speed?.settle === 'quick',
      })
      // A trial (speed spec 4): the helper inside the app's test build drives what it can.
      // The speed profile's `drive` (or TRAZO_DRIVE, speed spec 3.1).
      if (opts.speed?.drive !== 'agent') return phone
      try {
        return await withAgent(phone, {
          platform,
          device,
          appId,
          ...(target.scheme === undefined ? {} : { scheme: target.scheme }),
          ...(target.resetLink === undefined ? {} : { resetLink: target.resetLink }),
          keychain,
          stillShots: opts.speed.stillShots ?? 'changed',
          log: opts.log,
          exec: out,
        })
      } catch (e) {
        await phone.stop().catch(() => {})
        throw e
      }
    },
  }
}

export interface Setup {
  platform: PhonePlatform
  device: string
  appId: string
  target: TargetConfig
  profile: string
  log: (line: string) => void
  saved: Saved // device settings before `prepare`
  left?: string // the file that also keeps `saved` while the device is changed (`leftFile`)
  files?: string // the file that lists the files this session put on the device (`filesFile`)
  configDir: string // `upload` files are relative to it
  runDir: string // the fresh copies of uploaded files go in its `media/` folder
  keychain: boolean // iOS, `resetKeychain`: wipe the simulator's keychain before each flow
  prep: DevicePrep // run again after each relaunch, and before a capture when it was lost
  quick?: boolean // `settle: quick`: every tap waits less for the screen to settle (speed spec 3.4)
  now?: () => number // ms; tests pass a clock
  sleep?: (ms: number) => Promise<void> // tests pass one that moves their clock
  /** Runs a program on this machine (`xcrun`, `adb`) and returns its output; tests pass a fake. */
  exec?: (cmd: string, args: string[]) => Promise<string>
  /** A PNG of the device's screen, as `screenshot()` takes it; tests pass a fake. */
  shot?: () => Promise<Uint8Array>
}

/**
 * How long a screen read stays good for a step's decisions (the erase count, the `{ id, text }`
 * form): after it, the screen is read again. Steps of other targets (`api`, a site) can run for
 * minutes between the runner's read and the next phone step, and the app can change by itself.
 */
const SCREEN_MS = 1000

/**
 * How long a tap after typing waits for the keyboard to leave its element, in ms, and how often the
 * screen is read meanwhile. The app moves a button above the keyboard on its own clock: Maestro
 * tapped where the button was before, on the keyboard's 0 key (2026-12-10, an iOS login under
 * load), and typed a 0 instead of going on.
 */
export const KEYBOARD_WAIT_MS = 5000
export const KEYBOARD_READ_MS = 250

/** How often `longPress` with `hold` reads the screen while its element is not there yet, in ms. */
export const HOLD_READ_MS = 500

/**
 * How long, after `openLink` on iOS, the screen is looked at for «Open in "<app>"?», in ms: what a
 * link with no alert costs, where Maestro's own `when: visible` waited 7 s. A later alert is missed.
 */
export const OPEN_IN_WAIT_MS = 2000
/** How often the screen is read for it, in ms: each read is a round trip to the device. */
export const OPEN_IN_READ_MS = 200

/**
 * How long `tapNotification` on iOS lets the banner drop after the push before it taps its place,
 * in ms, when the screen could not be read to see the banner (the blind tap). The banner shows for
 * about 5 s and a Maestro `run` with one tap takes about 3.1 s on iOS (2026-12-10, iOS 27.2
 * simulator): a longer wait risks tapping after it went.
 */
export const BANNER_SETTLE_MS = 700
/**
 * How long `tapNotification` on iOS waits for the banner to show after the push, in ms. The banner
 * is not in Maestro's tree but it is in the device's screenshot: the top of the screen is compared
 * with how it looked, still, before the push. The first push after the simulator booted showed its
 * banner 5.5 s later, twice (2026-12-10); later pushes, within 0.5 s.
 */
export const BANNER_WAIT_MS = 12000
/** How often the screen is read meanwhile, in ms; each screenshot also takes about 0.5 s. */
export const BANNER_POLL_MS = 100
/** Once the banner shows, how long it is let finish dropping before the tap, in ms. */
export const BANNER_DROP_MS = 300
/** The share of the band under the status bar that must change for the banner to count as shown. */
export const BANNER_SHOWN = 0.2
/** Before the push, how long `notify` waits for the top of the screen to stand still, in ms. */
export const BANNER_STILL_MS = 3000

/** How long `notify` on Android waits for the app to post the notification, in ms. */
export const POST_WAIT_MS = 10000
/**
 * Android `notify`: if the app posts nothing this long after its notification link opened, the link is opened once
 * more. An app still settling after a link a few seconds before (a sign-in link) can drop the next one: it routes to
 * the link's screen and its own pending navigation runs over it before the screen posts. Long enough for an app that
 * posts a few seconds after the link, so the notification arrives in the background (see `notify` below).
 */
export const REOPEN_AFTER_MS = 8000
/** How long `notify` with `app: closed` waits on Android for the app's process to die, in ms. */
export const KILL_WAIT_MS = 3000
/**
 * `restart` and `link` on Android: how long `am kill` is sent again while the app's process lives, in
 * ms. Right after the home key the app may not count as in the background yet, and `am kill` ends only
 * a process that does; after this, `am force-stop` ends it (said in the run log).
 */
export const CLOSE_WAIT_MS = 5000
/** `restart` on Android: how long the app's process may take to show up after its launch, in ms. */
export const START_WAIT_MS = 5000
/**
 * `link` with `app: closed` on Android: how long after the app's process is gone the link is opened, in ms.
 * Opened 73 ms after `am kill`, the link never reached the app (it started with no link at all: the
 * activity was still being torn down, 2026-12-12); a person's link comes long after the system ended the
 * app. With the pause the run sees what a person would.
 */
export const LINK_AFTER_CLOSE_MS = 1500
/** How often the device is asked meanwhile, in ms. */
export const DEVICE_POLL_MS = 250
/**
 * `start: reset` (speed spec 3.7): how long after the reset link the app's `trazo-reset` element may take to
 * show, and then to go once the app reloads, in ms. Not seen in time: the flow relaunches as before.
 */
export const RESET_SHOW_MS = 3000
export const RESET_GONE_MS = 10000
/** The element a test build shows while its `resetLink` runs (speed spec 3.7). */
export const RESET_ID = 'trazo-reset'
/** Between two reads of the screen while waiting for the reset: a read itself takes 0.1 to 0.3 s. */
export const RESET_POLL_MS = 50

/**
 * The notifications of `appId` that Android shows now: the `NotificationRecord` lines of
 * `dumpsys notification` for that package.
 */
export function postedCount(dumpsys: string, appId: string): number {
  const pkg = new RegExp(`\\bpkg=${appId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`)
  return dumpsys.split('\n').filter((l) => l.includes('NotificationRecord(') && pkg.test(l)).length
}

/**
 * The `NotificationRecord` objects of `appId` in `dumpsys notification`, by their address. A post makes a new record,
 * also when it replaces a notification with the same id or tag (an app that keeps one notification per conversation
 * replaces it): the count stays, the address changes.
 */
export function postedRecords(dumpsys: string, appId: string): Set<string> {
  const pkg = new RegExp(`\\bpkg=${appId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`)
  const out = new Set<string>()
  for (const line of dumpsys.split('\n')) {
    if (!pkg.test(line)) continue
    const m = /NotificationRecord\((0x[0-9a-f]+)/.exec(line)
    if (m?.[1]) out.add(m[1])
  }
  return out
}

// `tapOn` says "Element not found"; `extendedWaitUntil` says "Assertion is false: … is visible".
const notFound = (message: string) =>
  /not found|no visible|not visible|Assertion is false/i.test(message)

/** Exported for tests, which give it a fake Maestro. */
export class PhoneSession implements Session {
  profile: string
  private maestro: Maestro | undefined
  private setup: Setup
  private ctx: CompileContext
  /** Per step as the runner passed it: the pieces that only passed through their text. */
  private usedText = new WeakMap<ResolvedStep, Set<number>>()
  private copies = 0 // fresh copies of uploaded files written so far, for unique names
  /**
   * Own names that Files picker uploads took this session, lower case, with the SHA-256 of the file
   * put there: the same file again picks the session's copy by that name, another file is numbered.
   */
  private named = new Map<string, string>()
  /** Files put in the iOS simulator's On My iPhone for the Files picker, removed at `stop`. */
  private placed: string[] = []
  /**
   * Files put on the Android device, by name, removed at `stop` with their media library rows:
   * the `addMedia` photos (Pictures) and the files pushed for the Files picker (Download).
   */
  private onDevice: { folder: Folder; name: string }[] = []
  /** The permissions of each relaunch that went through, in order: one per flow, for the replay file. */
  private launches: FlowPermissions[] = []
  /** Per relaunch, the command that set the flow's text size (`fontScale`), for the replay file. */
  private textSizes: (string | undefined)[] = []
  /** The `fontScale` the device has now; undefined: its own. */
  private textScale: number | undefined
  /**
   * The screen as last read (`inspect_screen`'s answer) and when (`now()`), until the next `run`
   * call: the runner reads it after each step, so the next step can decide from it without reading
   * it again, while it is younger than `SCREEN_MS`.
   */
  private screen: { raw: string; at: number } | undefined
  /**
   * Text was typed and no touch has been checked against the keyboard since: the keyboard is up,
   * and the app may still be moving what the next touch aims at out from under it. On the session,
   * not the step: a `type` that ends a `capture: false` step has no screen read after it, and the
   * next step's first tap would go unchecked. The runner's read after a captured step does not clear
   * it: the screen is still then, but the keyboard is still up, and the check is what keeps a tap
   * off a key; it reuses that read (`SCREEN_MS`), so it costs nothing more. A relaunch clears it.
   */
  private typing = false
  private now: () => number
  private sleep: (ms: number) => Promise<void>
  private exec: (cmd: string, args: string[]) => Promise<string>
  /** Notification payloads written so far (`<runDir>/notifications/<n>.apns`), for unique names. */
  private notices = 0
  /** When the last iOS notification was pushed (`now()`), for the banner's tap. */
  private pushed: number | undefined
  /** iOS: the top of the screen before the last push, still; undefined when it could not be read. */
  private bannerBase: Uint8Array | undefined
  /** iOS: whether the last `tapNotification` saw the banner before it tapped. */
  private bannerSeen = false
  private shot: () => Promise<Uint8Array>

  constructor(maestro: Maestro, setup: Setup) {
    this.maestro = maestro
    this.setup = setup
    this.profile = setup.profile
    this.now = setup.now ?? Date.now
    this.sleep = setup.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.exec = setup.exec ?? ((cmd, args) => out(cmd, args))
    this.shot = setup.shot ?? (() => screenshot(setup.platform, setup.device))
    this.ctx = { platform: setup.platform, configDir: setup.configDir }
    if (setup.target.scheme) this.ctx.scheme = setup.target.scheme
    if (setup.target.notificationLink) this.ctx.notificationLink = setup.target.notificationLink
    // The replay file compiles with the same context, so it taps as the run did.
    if (setup.quick) this.ctx.quick = true
  }

  private get m(): Maestro {
    if (!this.maestro) throw new Error('The maestro session is closed.')
    return this.maestro
  }

  private run(commands: Command[]): Promise<void> {
    this.screen = undefined
    return this.m.run(flowYaml(this.setup.appId, commands))
  }

  async relaunch(start?: {
    permissions?: FlowPermissions
    fontScale?: number
    reset?: boolean
  }): Promise<void> {
    let wiped = false // the keychain, already, by a reset in place that did not happen
    // The flow before passed and both start alike: the app wipes itself in place (speed spec 3.7).
    if (
      start?.reset &&
      this.setup.target.resetLink !== undefined &&
      this.setup.target.scheme !== undefined &&
      this.textScale === undefined
    ) {
      const began = this.now()
      const why = await this.resetInPlace(this.setup.target.resetLink)
      if (why === undefined) {
        this.setup.log(`reset in place in ${this.now() - began} ms`)
        this.typing = false // the app's code starts again, with no keyboard up
        this.profile = this.setup.profile
        // The replay file still starts the flow with a relaunch: the same start, with Maestro alone.
        this.launches.push({})
        this.textSizes.push(undefined)
        return
      }
      this.setup.log(`reset in place did not happen (${why}); relaunching`)
      wiped = this.setup.keychain
    }
    // `clearState` leaves the app's keychain items: an app that keeps its session there would
    // start signed in. The reset wipes the whole simulator's keychain (said at session start).
    if (this.setup.keychain && !wiped) await resetKeychain(this.setup.device)
    // The flow's text size before the app starts, which reads it then; a flow without one gets the
    // device's own back. Its captures go under a profile of their own (`-text150`): the same screen
    // in large text is not compared with its default size.
    const { platform, device } = this.setup
    const scale = start?.fontScale
    if (scale !== this.textScale) {
      const line = await setFontScale(platform, device, this.setup.saved, scale, this.setup.left)
      if (line !== undefined) this.setup.log(line)
      this.textScale = scale
    }
    this.profile =
      scale === undefined
        ? this.setup.profile
        : `${this.setup.profile}-text${Math.round(scale * 100)}`
    // Every launch sets every permission: the flow's own, the rest `allow`. So none is left from
    // the flow before (spec 6.4).
    const permissions = start?.permissions ?? {}
    await this.run([launchApp(this.setup.appId, this.setup.platform, permissions)])
    this.typing = false // the app starts again, with no keyboard up
    // `clearState` relaunches the app, which can bring the live status bar back.
    await this.setup.prep.again()
    this.launches.push(permissions)
    this.textSizes.push(
      scale === undefined
        ? undefined
        : fontScaleCommand(
            platform,
            device,
            platform === 'ios' ? contentSizeFor(scale).category : String(scale),
          ).join(' '),
    )
  }

  /**
   * Opens the target's `resetLink` with the app in front, straight through the device (`xcrun simctl
   * openurl`, `adb shell am start`): with the app in front iOS does not ask «Open in …?». Then reads the
   * screen until the app's `trazo-reset` element has shown and gone, so the next screen read is the
   * reloaded app's. Returns why not, or undefined.
   */
  private async resetInPlace(path: string): Promise<string | undefined> {
    const { platform, device, appId, target } = this.setup
    const link = `${target.scheme}://${path.replace(/^\//, '')}`
    // As before a relaunch: the reset link wipes the app's own keychain items, this the whole simulator's.
    if (this.setup.keychain) await resetKeychain(device)
    try {
      if (platform === 'ios') await this.exec('xcrun', ['simctl', 'openurl', device, link])
      else
        await this.exec('adb', [
          '-s',
          device,
          'shell',
          `am start -a android.intent.action.VIEW -d '${link.replaceAll("'", "'\\''")}' ${appId}`,
        ])
    } catch (e) {
      return `opening ${link}: ${firstLine(e)}`
    }
    let answered = false
    // The answer to «Open in …?», while Maestro runs it: a relaunch after a failed reset waits for it, as the
    // Maestro client does not queue its calls.
    let answering: Promise<unknown> | undefined
    let givenUp = false
    const shows = async (deadline: number) => {
      const raw = await this.m.inspect()
      // A look that came back at or past its wait, or after the reset was given up, counts as not seen in either
      // loop and answers nothing: the caller may be relaunching.
      if (givenUp || this.now() >= deadline) throw new Error('late')
      // The app was not in front after all: iOS asks «Open in …?». Answered, the link reaches the app.
      if (platform === 'ios' && !answered && showsText(raw, OPEN_IN_QUESTION)) {
        answered = true
        answering = this.run([OPEN_IN_ANSWER])
        await answering
        return false
      }
      return showsId(raw, RESET_ID)
    }
    // Each look may take only what is left of its wait: a look that would answer later counts as not seen.
    // None starts past its wait, and one that answers past it counts as not seen either.
    const by = async (deadline: number) => {
      if (this.now() >= deadline) throw new Error('late')
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('late')), Math.max(deadline - this.now(), 0))
        timer.unref()
      })
      const seen = await Promise.race([shows(deadline), late]).finally(() => clearTimeout(timer))
      if (this.now() >= deadline) throw new Error('late')
      return seen
    }
    const failed = async (why: string) => {
      givenUp = true
      await answering?.catch(() => {})
      return why
    }
    const seenBy = this.now() + RESET_SHOW_MS
    while (!(await by(seenBy).catch(() => false))) {
      if (this.now() >= seenBy)
        return failed(`\`${RESET_ID}\` did not show within ${RESET_SHOW_MS / 1000} s`)
      await this.sleep(RESET_POLL_MS)
    }
    const goneBy = this.now() + RESET_GONE_MS
    while (await by(goneBy).catch(() => true)) {
      if (this.now() >= goneBy)
        return failed(`\`${RESET_ID}\` was still on the screen after ${RESET_GONE_MS / 1000} s`)
      await this.sleep(RESET_POLL_MS)
    }
    this.screen = undefined
    return undefined
  }

  /**
   * For a start the provider did not do itself (the helper's reset in place, speed spec 3.8): what a relaunch
   * keeps besides starting the app, so the replay file, the profile and the keyboard state stay as with
   * `relaunch`.
   */
  async launchedOutside(permissions: FlowPermissions = {}): Promise<void> {
    this.typing = false
    this.screen = undefined
    this.profile = this.setup.profile
    this.launches.push(permissions)
    this.textSizes.push(undefined)
  }

  async step(step: ResolvedStep, values: Record<string, string>): Promise<StepResult> {
    const started = Date.now()
    // Said with any failure of the step after an iOS `tapNotification`, the runner's checks too.
    let caveat: string | undefined
    const done = (error?: string): StepResult => {
      const r: StepResult =
        error === undefined
          ? { ok: true, ms: Date.now() - started }
          : { ok: false, error, ms: Date.now() - started }
      if (caveat !== undefined) r.caveat = caveat
      return r
    }
    // `capture: false` (spec 6.4): what the screen shows is kept nowhere, so no error quotes it.
    const kept = step.capture !== false
    let pieces: Piece[]
    try {
      const filled = fill(step, values)
      pieces = compileStep(filled, { ...this.ctx, media: await this.media(filled) })
    } catch (e) {
      return done(e instanceof Error ? e.message : String(e))
    }
    // Each photo the step adds stays in Pictures until `stop`, and each video in Movies, also when
    // the step fails after it.
    if (this.setup.platform === 'android') {
      const before = this.onDevice.length
      for (const p of pieces)
        if (p.kind === 'run')
          for (const c of p.commands)
            if (typeof c === 'object' && Array.isArray(c.addMedia))
              for (const f of c.addMedia as string[])
                this.onDevice.push({ folder: mediaFolder(basename(f)), name: basename(f) })
      if (this.onDevice.length > before) this.keepFiles()
    }
    // Every `run` call costs a fixed time besides its commands (on iOS about 1.3 s, Maestro's crash
    // check at the end of each flow), so the step's commands go in as few calls as give the same
    // result (speed spec 3.6). A call ends only where the provider must read the screen, wait on
    // the device, or catch one piece's failure.
    let batch: { what: string; commands: Command[] }[] = []
    const flush = async (): Promise<string | undefined> => {
      if (batch.length === 0) return undefined
      const queued = batch
      batch = []
      try {
        await this.run(queued.flatMap((q) => q.commands))
        return undefined
      } catch (e) {
        const whats = [...new Set(queued.map((q) => q.what))]
        return `${capital(whats.length === 1 ? (whats[0] ?? 'The step') : 'The step')}: ${firstLine(e)}`
      }
    }
    /** The screen as it is now (null: it cannot be read): what is queued runs first. */
    const look = async (): Promise<{ failed: string } | { raw: string | null }> => {
      const failed = await flush()
      if (failed) return { failed }
      if (this.screen === undefined || this.now() - this.screen.at > SCREEN_MS) {
        const raw = await this.m.inspect().catch(() => undefined)
        this.screen = raw === undefined ? undefined : { raw, at: this.now() }
      }
      return { raw: this.screen?.raw ?? null }
    }
    // As many characters as the field shows (`eraseCount`), none for an empty field: each one is a
    // key event, slow on Android. The fixed count only when the field cannot be read.
    const erase = (raw: string | null, p: Extract<Piece, { kind: 'erase' }>) => {
      const count = readable(raw, (r) => eraseCount(r, p.of)) ?? ERASE_CHARACTERS
      if (count > 0) batch.push({ what: p.what, commands: [eraseText(count)] })
    }
    /** Waits until the keyboard is off the element `sel` names; returns why it never was. */
    const offKeyboard = async (p: { what: string }, sel: Selector) => {
      this.typing = false
      const seen = await look()
      if ('failed' in seen) return seen.failed
      const deadline = this.now() + KEYBOARD_WAIT_MS
      let raw = seen.raw
      while (readable(raw, (r) => underKeyboard(r, sel)) === true) {
        if (this.now() >= deadline)
          return `${capital(p.what)}: ${label(sel)} is still under the keyboard after ${KEYBOARD_WAIT_MS / 1000} s; a tap there would press a key.`
        await this.sleep(KEYBOARD_READ_MS)
        raw = await this.m.inspect().catch(() => null)
        this.screen = raw === null ? undefined : { raw, at: this.now() }
      }
      return undefined
    }
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i] as Piece
      if (p.kind === 'run' && this.typing && p.touches !== undefined) {
        const failed = await offKeyboard(p, p.touches)
        if (failed) return done(failed)
      }
      if (p.kind === 'run' && p.commands.some((c) => typeof c === 'object' && 'inputText' in c))
        this.typing = true
      if (p.kind === 'run' && p.hint === undefined) {
        // `type` taps its field, then erases it: the field is read before the tap, so tap, erase
        // and text go in one call. Focusing a field does not change what it shows.
        const next = pieces[i + 1]
        const typed = next?.kind === 'erase' ? next : undefined
        let raw: string | null = null
        if (p.fallback !== undefined || typed !== undefined) {
          const seen = await look()
          if ('failed' in seen) return done(seen.failed)
          raw = seen.raw
        }
        if (p.fallback !== undefined) {
          // `{ id, text }` joins the call only when the screen shows the id. Otherwise it runs
          // alone as it always did: the id with Maestro's wait for it, then the text when the id
          // never comes. The text on the screen proves nothing: the id may come later.
          const of = p.of
          if (!(of && readable(raw, (r) => showsId(r, of.id)))) {
            const failed = await this.alone(p, step, i)
            if (failed) return done(failed)
            continue // the erase after it reads the screen again
          }
        }
        batch.push({ what: p.what, commands: p.commands })
        if (typed) {
          erase(raw, typed)
          i++
        }
        continue
      }
      if (p.kind === 'erase') {
        // Its tap ran alone: the field as it is after the tap.
        const seen = await look()
        if ('failed' in seen) return done(seen.failed)
        erase(seen.raw, p)
        continue
      }
      const failed = await flush()
      if (failed) return done(failed)
      if (p.kind === 'run') {
        const failed = await this.alone(p, step, i)
        if (failed) return done(failed)
      } else if (p.kind === 'picker') {
        const why = await waitForPhoto({
          name: basename(p.file),
          shell: (command) => adbShell(this.setup.device, command),
          inspect: () => this.m.inspect(),
          timeout: p.timeout,
          log: this.setup.log,
        })
        if (why !== undefined)
          return done(
            kept
              ? `${capital(p.what)}: after ${p.timeout / 1000} s, ${why}.${why === NO_LABELS ? ` ${p.hint}` : ''}`
              : `${capital(p.what)}: after ${p.timeout / 1000} s, the picker did not show the new photo first (what it shows is not kept: capture: false).`,
          )
      } else if (p.kind === 'place') {
        const why = await this.place(p.file, p.timeout, p.push)
        if (why !== undefined) return done(`${capital(p.what)}: ${why}`)
      } else if (p.kind === 'hold') {
        if (this.typing) {
          const failed = await offKeyboard(p, p.of)
          if (failed) return done(failed)
        }
        const why = await this.hold(p)
        if (why !== undefined) return done(`${capital(p.what)}: ${why}`)
      } else if (p.kind === 'cold') {
        const why = await this.cold(p)
        if (why !== undefined) return done(`${capital(p.what)}: ${why}`)
      } else if (p.kind === 'notify') {
        const why = await this.notify(p)
        if (why !== undefined) return done(`${capital(p.what)}: ${why}`)
      } else if (p.kind === 'tapNotification') {
        const why = await this.tapNotification(p)
        if (why !== undefined) return done(`${capital(p.what)}: ${why}`)
        if (this.setup.platform === 'ios')
          caveat = this.bannerSeen
            ? `On iOS Trazo saw the notification's banner and tapped its middle: the tap did not open the app where "${p.text}" leads.`
            : `On iOS Trazo taps the notification's banner by its place, without seeing it first: the notification "${p.text}" may not have been shown, or its banner was gone before the tap.`
      } else if (p.kind === 'openIn') {
        // The answer joins the next call. A screen that cannot be read gets Maestro's own
        // conditional answer, slow when the alert is absent, so the app is never left behind it.
        const shown = await this.openInShown()
        if (shown === undefined) {
          const failed = await this.alone(
            { kind: 'run', what: p.what, commands: p.commands },
            step,
            i,
          )
          if (failed) return done(failed)
        } else if (shown) batch.push({ what: p.what, commands: p.answer })
      } else {
        const got = await this.poll(p.of, p.equals, p.timeout)
        if (got !== undefined)
          return done(
            kept
              ? `${capital(p.what)}: ${label(p.of)} reads ${got}, not "${p.equals}".`
              : `${capital(p.what)}: ${label(p.of)} does not read "${p.equals}" (what it reads is not kept: capture: false).`,
          )
      }
    }
    const failed = await flush()
    return done(failed)
  }

  /**
   * `longPress` with `hold`: reads the screen until it shows the element (up to `timeout`), then
   * swipes from its middle to its middle in `ms`. Maestro has no long press with a duration, and
   * its `swipe` takes points, not an element, for a start and an end. Returns why it failed.
   */
  private async hold(_p: Extract<Piece, { kind: 'hold' }>): Promise<string | undefined> {
    // Refused on both phones (2026-12-12, iOS 27.2 simulator and API 36 emulator): no way of holding reached a React
    // Native app as a press held and then released. Maestro's swipe in place never released on iOS and reached Android
    // as a tap; `adb shell input swipe x y x y ms` sends moves, and a scrolling parent took the touch (a release before
    // the hold began); `input motionevent DOWN … UP` held, but the app never matched the separate UP to its press.
    return `a longPress with \`hold\` does not work on ${this.setup.platform === 'ios' ? 'iOS' : 'Android'}: the app never sees the press held and then released. Run the step on the web (\`only: [web]\`).`
  }

  /**
   * One piece in its own call: a piece with a hint says it when Maestro does not find what it
   * looks for; a piece with a fallback is retried once with the text. Returns why it failed.
   */
  private async alone(
    p: Extract<Piece, { kind: 'run' }>,
    step: ResolvedStep,
    i: number,
  ): Promise<string | undefined> {
    try {
      await this.run(p.commands)
      return undefined
    } catch (e) {
      const message = firstLine(e)
      if (p.hint && notFound(message))
        return `${capital(p.what)}: ${p.hint} Maestro said: ${message}`
      if (!notFound(message) || !p.fallback) return `${capital(p.what)}: ${message}`
    }
    try {
      await this.run(p.fallback)
    } catch (e2) {
      return `${capital(p.what)}: not found by id or by text: ${firstLine(e2)}`
    }
    this.markText(step, i)
    return undefined
  }

  /**
   * `restart` and `link`: the app's process ends with its data kept, as when a person swipes it away
   * or the system reclaims it, then the app starts again: by its launcher, or by the link (on iOS
   * the `openIn` piece after it answers «Open in …?»). Returns why not, or undefined.
   * - iOS: `xcrun simctl terminate`, then `xcrun simctl launch` or Maestro's `openLink`.
   * - Android: the home key, then `am kill` until the process is gone (`am force-stop` after
   *   `CLOSE_WAIT_MS`, said in the run log), then the launcher's intent (`am start -W`) or `openLink`.
   * Maestro's `launchApp` is not used: it sets every permission (`all: allow` when given none), and
   * the app would lose what the flow's start and its own questions gave it.
   */
  private async cold(p: Extract<Piece, { kind: 'cold' }>): Promise<string | undefined> {
    const { platform, device, appId } = this.setup
    this.typing = false // the app starts again, with no keyboard up
    const shell = (command: string) => this.exec('adb', ['-s', device, 'shell', command])
    const pid = async () => (await shell(`pidof ${appId} || true`).catch(() => '?')).trim()
    if (platform === 'ios') {
      const failed = await this.exec('xcrun', ['simctl', 'terminate', device, appId]).then(
        () => undefined,
        (e: unknown) =>
          // Not running is closed already.
          /found nothing to terminate/i.test(String(e))
            ? undefined
            : `\`xcrun simctl terminate\` failed: ${firstLine(e)}`,
      )
      if (failed) return failed
    } else {
      try {
        await this.run([{ pressKey: 'home' }])
      } catch (e) {
        return `the home key: ${firstLine(e)}`
      }
      const until = this.now() + CLOSE_WAIT_MS
      for (;;) {
        await shell(`am kill ${appId}`).catch(() => {})
        const left = await pid()
        if (left === '') break
        if (this.now() >= until) {
          this.setup.log(
            `${appId} was still running ${CLOSE_WAIT_MS / 1000} s after \`am kill\` (pid ${left}); ended with \`am force-stop\`, which also removes its notifications`,
          )
          await shell(`am force-stop ${appId}`).catch(() => {})
          const still = await pid()
          if (still !== '')
            return `${appId} was still running after \`am kill\` and \`am force-stop\` (pid ${still}), so the app is not closed.`
          break
        }
        await this.sleep(DEVICE_POLL_MS)
      }
    }
    if (p.link !== undefined) {
      if (platform === 'android') await this.sleep(LINK_AFTER_CLOSE_MS)
      try {
        await this.run([{ openLink: p.link }])
      } catch (e) {
        return `opening ${p.link}: ${firstLine(e)}`
      }
    } else if (platform === 'ios') {
      try {
        await this.exec('xcrun', ['simctl', 'launch', device, appId])
      } catch (e) {
        return `\`xcrun simctl launch\` failed: ${firstLine(e)}`
      }
    } else {
      // The launcher's own start: MAIN and LAUNCHER at the app's launcher activity, with -W so it
      // returns once the activity is up. It was `monkey`, which on an API 36 emulator exited 251 after
      // launching, and right after `am kill` sometimes launched nothing at all (2026-12-12, 2 of 2).
      const activity =
        (
          await shell(
            `cmd package resolve-activity --brief -c android.intent.category.LAUNCHER ${appId}`,
          ).catch(() => '')
        )
          .trim()
          .split('\n')
          .pop()
          ?.trim() ?? ''
      if (!activity.startsWith(`${appId}/`))
        return `${appId} has no launcher activity (\`cmd package resolve-activity\` said: ${activity || 'nothing'}).`
      const start = `am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${activity}`
      let said = ''
      await shell(start).catch((e: unknown) => {
        said = firstLine(e).replace(/\.$/, '')
      })
      const until = this.now() + START_WAIT_MS
      while ((await pid()) === '') {
        if (this.now() >= until)
          return `${appId} had no process ${START_WAIT_MS / 1000} s after \`${start}\`${said ? ` (it said: ${said})` : ''}.`
        await this.sleep(DEVICE_POLL_MS)
      }
    }
    // A new start can bring the device's own status bar back, as a relaunch does.
    await this.setup.prep.again()
    return undefined
  }

  /**
   * `notify`: the app leaves the screen as `app` says, then the notification arrives. Returns why
   * not, or undefined. Never `am force-stop` on Android: it also removes the app's notifications.
   */
  private async notify(p: Extract<Piece, { kind: 'notify' }>): Promise<string | undefined> {
    const { platform, device, appId, runDir } = this.setup
    this.typing = false // the app leaves the screen, and its keyboard with it
    if (platform === 'ios') {
      // To the background with the home key; closed: its process ended (`simctl terminate`).
      if (p.app === 'background') {
        const failed = await this.run([{ pressKey: 'home' }]).then(
          () => undefined,
          (e: unknown) => `the home key: ${firstLine(e)}`,
        )
        if (failed) return failed
      } else {
        const failed = await this.exec('xcrun', ['simctl', 'terminate', device, appId]).then(
          () => undefined,
          (e: unknown) =>
            // Not running is closed already.
            /found nothing to terminate/i.test(String(e))
              ? undefined
              : `\`xcrun simctl terminate\` failed: ${firstLine(e)}`,
        )
        if (failed) return failed
      }
      // The top of the screen as it stands before the push, for `tapNotification` to see the banner.
      this.bannerBase = await this.stillBand()
      const file = join(runDir, 'notifications', `${++this.notices}.apns`)
      try {
        await mkdir(dirname(file), { recursive: true })
        await writeFile(file, p.payload)
        await this.exec('xcrun', ['simctl', 'push', device, appId, file])
      } catch (e) {
        return `\`xcrun simctl push\` failed: ${firstLine(e)}`
      }
      this.pushed = this.now()
      return undefined
    }
    // Android: the app posts the notification itself, from its test-only link.
    const shell = (command: string) => this.exec('adb', ['-s', device, 'shell', command])
    const read = () => shell('dumpsys notification --noredact')
    let before: Set<string>
    let shown: number
    // The link, then the home key at once: an app that posts a few seconds after its link gets the notification in
    // the background, as a real push arrives, and not through its foreground handling (which may hide a notification
    // for the screen it is on, or dismiss it).
    const openThenHome = async () => {
      await this.run([{ openLink: p.link }])
      await this.run([{ pressKey: 'home' }])
    }
    try {
      const dumpsys = await read()
      before = postedRecords(dumpsys, appId)
      shown = postedCount(dumpsys, appId)
      await openThenHome()
    } catch (e) {
      return firstLine(e)
    }
    // Posted: a record that was not there before (a new notification, or one that replaced another).
    const posted = async () => {
      const dumpsys = await read().catch(() => '')
      shown = postedCount(dumpsys, appId)
      return [...postedRecords(dumpsys, appId)].some((r) => !before.has(r))
    }
    let reopened = false
    let until = this.now() + REOPEN_AFTER_MS
    for (;;) {
      if (await posted()) break
      if (this.now() >= until) {
        if (reopened)
          return `the app posted no notification within ${POST_WAIT_MS / 1000} s after its notification link opened a second time (\`dumpsys notification\` shows ${shown} of ${appId}, none new).`
        // See REOPEN_AFTER_MS: the first link may have been dropped by an app still settling.
        reopened = true
        this.setup.log(
          `notify: the app posted nothing ${REOPEN_AFTER_MS / 1000} s after its link; opening it again`,
        )
        try {
          await openThenHome()
        } catch (e) {
          return firstLine(e)
        }
        until = this.now() + POST_WAIT_MS
        continue
      }
      await this.sleep(DEVICE_POLL_MS)
    }
    if (p.app === 'background') return undefined
    // `am kill` ends a process in the background and leaves its notifications, as when the system
    // reclaims it.
    try {
      await shell(`am kill ${appId}`)
    } catch (e) {
      return `\`am kill ${appId}\` failed: ${firstLine(e)}`
    }
    const dead = this.now() + KILL_WAIT_MS
    for (;;) {
      const pid = (await shell(`pidof ${appId} || true`).catch(() => '?')).trim()
      if (pid === '') return undefined
      if (this.now() >= dead)
        return `${appId} was still running ${KILL_WAIT_MS / 1000} s after \`am kill\` (pid ${pid}), so the app is not closed.`
      await this.sleep(DEVICE_POLL_MS)
    }
  }

  /**
   * `tapNotification`. iOS: the banner's place, as soon as it has dropped after the push. Android:
   * the notification shade opened, then the notification by its text. The app comes to the front,
   * perhaps started anew: no keyboard, and the device prep again. Returns why not, or undefined.
   */
  private async tapNotification(
    p: Extract<Piece, { kind: 'tapNotification' }>,
  ): Promise<string | undefined> {
    const { platform, device } = this.setup
    if (platform === 'ios') {
      const base = this.bannerBase
      this.bannerBase = undefined
      this.bannerSeen = false
      if (base !== undefined) {
        // Tap only once the banner is there: the top of the screen changed from how it stood.
        const until = this.now() + BANNER_WAIT_MS
        for (;;) {
          const band = await this.shot().then(bannerBand, () => undefined)
          if (band !== undefined && bandChange(base, band) >= BANNER_SHOWN) break
          if (this.now() >= until) {
            this.pushed = undefined
            return `its banner did not show within ${BANNER_WAIT_MS / 1000} s of the push (the top of the screen did not change), so Trazo did not tap.`
          }
          await this.sleep(BANNER_POLL_MS)
        }
        this.bannerSeen = true
        await this.sleep(BANNER_DROP_MS)
      } else {
        // The screen could not be read: tap where the banner drops, once it has had time to.
        const wait = this.pushed === undefined ? 0 : BANNER_SETTLE_MS - (this.now() - this.pushed)
        if (wait > 0) await this.sleep(wait)
      }
      this.pushed = undefined
    } else {
      try {
        await this.exec('adb', ['-s', device, 'shell', 'cmd statusbar expand-notifications'])
      } catch (e) {
        return `the notification shade did not open: ${firstLine(e)}`
      }
    }
    let failed: string | undefined
    try {
      await this.run(p.commands)
    } catch (e) {
      const message = firstLine(e)
      failed = p.hint && notFound(message) ? `${p.hint} Maestro said: ${message}` : message
    }
    this.typing = false
    await this.setup.prep.again()
    return failed
  }

  /**
   * iOS: the band where a banner drops, once two reads in a row agree (the home key's or the app's
   * closing animation done), for up to `BANNER_STILL_MS`. Undefined when the screen cannot be read:
   * `tapNotification` then taps blind, as before.
   */
  private async stillBand(): Promise<Uint8Array | undefined> {
    try {
      let last = await bannerBand(await this.shot())
      const until = this.now() + BANNER_STILL_MS
      for (;;) {
        await this.sleep(BANNER_POLL_MS)
        const next = await bannerBand(await this.shot())
        if (bandChange(last, next) < 0.01 || this.now() >= until) return next
        last = next
      }
    } catch {
      return undefined
    }
  }

  /**
   * Whether iOS asks «Open in "<app>"?» after `openLink`: the screen read every `OPEN_IN_READ_MS`
   * for up to `OPEN_IN_WAIT_MS`. Undefined when a read fails. The last read stays as the screen.
   */
  private async openInShown(): Promise<boolean | undefined> {
    const until = this.now() + OPEN_IN_WAIT_MS
    for (;;) {
      let shown: boolean
      try {
        const raw = await this.m.inspect()
        shown = showsText(raw, OPEN_IN_QUESTION)
        this.screen = { raw, at: this.now() }
      } catch {
        this.screen = undefined
        return undefined
      }
      if (shown) return true
      if (this.now() >= until) return false
      await this.sleep(OPEN_IN_READ_MS)
    }
  }

  /** The step's piece `i` ran in its text form: the replay file writes it so. */
  private markText(step: ResolvedStep, i: number): void {
    const used = this.usedText.get(step) ?? new Set<number>()
    used.add(i)
    this.usedText.set(step, used)
  }

  /**
   * A fresh copy for each upload in the step, written now in the run folder: the photo library
   * dates a photo by its file, and the picker takes the newest, so the copy must be the newest.
   * The step compiles its uploads in order, so each call hands out the next copy of that file.
   * A Files picker upload keeps the file's own name when it may (`ownName`): the app under test
   * shows the picked file's name, as the web does, and the same in every run.
   */
  private async media(step: ResolvedStep): Promise<(file: string) => string> {
    const { configDir, runDir } = this.setup
    const copies = await freshCopies(
      step,
      configDir,
      runDir,
      () => ++this.copies,
      async (upload, real, from) => upload.picker === 'files' && (await this.ownName(real, from)),
    )
    return (file) => copies.get(file)?.shift() ?? uploadPath(configDir, file)
  }

  /**
   * Whether a Files picker upload may put its file on the device under its own name, and takes it
   * for the session if so: only when the device has no file by that name where Trazo puts it (On
   * My iPhone; on Android the folder, or anywhere in the media library, since Recent lists it all),
   * ignoring case, as Maestro's match does: the picker would take either, and `stop` would remove
   * the device's own file. An earlier upload of the session that took the name with the same file
   * lets it keep the name (2026-12-10: two flows of one run sent the same document, and the second
   * showed a numbered name); with another file, it is numbered. A name `stop` could not remove, or
   * a device Trazo cannot read, gets the numbered name too.
   */
  private async ownName(name: string, from: string): Promise<boolean> {
    const key = name.toLowerCase()
    if (!safeName(name)) return false
    const { platform, device, log } = this.setup
    const numbered = (why: string) => {
      log(`upload: ${why}, so Trazo gives its copy of ${name} a numbered name`)
      return false
    }
    const content = createHash('sha256')
      .update(await readFile(from))
      .digest('hex')
    const earlier = this.named.get(key)
    if (earlier !== undefined) {
      if (earlier !== content)
        return numbered(`an earlier upload of this session put another file named ${name}`)
      // On Android a photo goes in with `addMedia`, which would add a second photo by the name.
      if (platform === 'android' && isPhoto(name))
        return numbered(`an earlier upload of this session added a photo named ${name}`)
      return true
    }
    if (platform === 'ios') {
      try {
        const there = await readdir(await onMyIPhone(device)).catch((e: NodeJS.ErrnoException) => {
          if (e.code === 'ENOENT') return []
          throw e
        })
        if (there.some((f) => f.toLowerCase() === key))
          return numbered(`On My iPhone already has a file named ${name}`)
      } catch (e) {
        return numbered(`On My iPhone could not be read (${firstLine(e)})`)
      }
    } else {
      const folder: Folder = isPhoto(name) ? 'Pictures' : 'Download'
      const command = takenCommand(folder, name) as string
      let out: string
      try {
        out = await adbShell(device, command)
      } catch (e) {
        return numbered(`the device could not be asked for a file named ${name} (${firstLine(e)})`)
      }
      if (!nameFree(out))
        return numbered(
          /^on disk$|^Row: /m.test(out)
            ? `the device already has a file named ${name}`
            : `the device's answer about a file named ${name} was not understood (${firstLine(out)})`,
        )
    }
    this.named.set(key, content)
    return true
  }

  /**
   * Puts a file where the system Files picker finds it. On iOS, a copy in the simulator's On My
   * iPhone, removed at `stop`. On Android, once the media library has it: a photo where `addMedia`
   * put it; another file pushed to `push` (in Download) and scanned, removed at `stop`.
   * Returns why not, or undefined.
   */
  private async place(file: string, timeout: number, push?: string): Promise<string | undefined> {
    const { platform, device } = this.setup
    if (platform === 'ios') {
      try {
        const folder = await onMyIPhone(device)
        await mkdir(folder, { recursive: true })
        const to = join(folder, basename(file))
        // The same file again (`ownName`): the session's copy is there already, whole. By the name
        // ignoring case, as `ownName` keys it and as APFS finds it.
        const mine = this.placed.find((p) => p.toLowerCase() === to.toLowerCase())
        if (mine !== undefined && (await sameBytes(mine, file))) return undefined
        // Never over a file the session did not put there: a copy cut halfway is the session's. A
        // clone where the disk can (APFS): a 300 MB file costs no time and no space.
        await copyFile(file, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE).catch(
          (e: NodeJS.ErrnoException) => {
            if (e.code !== 'EEXIST') {
              this.placed.push(to)
              this.keepFiles()
            }
            throw e
          },
        )
        this.placed.push(to)
        this.keepFiles()
        return undefined
      } catch (e) {
        return `the file could not be put in the simulator's On My iPhone: ${firstLine(e)}`
      }
    }
    const name = basename(file)
    if (push !== undefined) {
      // Kept before the push: a push cut halfway can leave part of the file. The same file again
      // (`ownName`) is pushed over the session's own copy.
      if (
        !this.onDevice.some(
          (f) => f.folder === 'Download' && f.name.toLowerCase() === name.toLowerCase(),
        )
      )
        this.onDevice.push({ folder: 'Download', name })
      this.keepFiles()
      try {
        await adbPush(device, file, push)
      } catch (e) {
        return `the file could not be pushed to ${push}: ${firstLine(e)}`
      }
    }
    const why = await waitForLibrary({
      name,
      folder: push === undefined ? 'Pictures' : 'Download',
      shell: (command) => adbShell(device, command),
      timeout,
      log: this.setup.log,
    })
    return why === undefined
      ? undefined
      : `after ${timeout / 1000} s, ${why}. The Files picker's Recent lists the media library's files.`
  }

  /** Undefined once the element reads `equals`, by its text or by what is written in it; else what it read, for the error. */
  private async poll(of: Selector, equals: string, timeout: number): Promise<string | undefined> {
    const until = Date.now() + timeout
    for (;;) {
      this.screen = undefined // a read that fails leaves none: an old one would answer for it
      const got = await this.read(of, 0).catch(() => '')
      const raw = (this.screen as { raw: string } | undefined)?.raw
      const written = raw === undefined ? undefined : readable(raw, (r) => writtenIn(r, of))
      if (got === equals || written === equals) return undefined
      if (Date.now() > until)
        return written === undefined || written === got
          ? `"${got}"`
          : `"${got}" with "${written}" in it`
      await new Promise((r) => setTimeout(r, 500))
    }
  }

  async screenshot(): Promise<Uint8Array> {
    await this.setup.prep.beforeCapture()
    return await screenshot(this.setup.platform, this.setup.device)
  }

  async tree(): Promise<ElementNode> {
    const raw = await this.m.inspect()
    this.screen = { raw, at: this.now() }
    return normalize(raw)
  }

  async read(selector: Selector, timeout = DEFAULT_TIMEOUT): Promise<string> {
    const until = Date.now() + timeout
    for (;;) {
      const node = findBy(await this.tree(), selector)
      if (node) return textOf(node)
      if (Date.now() > until)
        throw new Error(`${label(selector)} is not on the screen, so it cannot be read.`)
      await new Promise((r) => setTimeout(r, 500))
    }
  }

  replay(flows: ResolvedStep[][]): ReplayFile | undefined {
    if (flows.every((f) => f.length === 0)) return undefined
    return {
      file: `replay-${this.setup.target.name}-${this.setup.platform}.yaml`,
      content: replayFlow(
        this.setup.appId,
        flows,
        this.ctx,
        (s) => this.usedText.get(s),
        this.setup.keychain ? this.setup.device : undefined,
        this.setup.device,
        this.launches,
        this.textSizes,
      ),
    }
  }

  /**
   * Writes the list of files this session has on the device to `setup.files` (a temp file, then a
   * rename), or removes it when there are none. Written before each push, so a run cut halfway
   * still names what it may have left.
   */
  private keepFiles(): void {
    const file = this.setup.files
    if (file === undefined) return
    try {
      if (this.onDevice.length === 0 && this.placed.length === 0) {
        rmSync(file, { force: true })
        return
      }
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(
        `${file}.tmp`,
        `${JSON.stringify({ android: this.onDevice, ios: this.placed })}\n`,
      )
      renameSync(`${file}.tmp`, file)
    } catch (e) {
      this.setup.log(`${file} could not be written: ${firstLine(e)}`)
    }
  }

  async stop(): Promise<void> {
    // No new call from here on.
    const maestro = this.maestro
    this.maestro = undefined
    // The device's settings go back first: it is quick, and what matters most to finish when the
    // run is cut (the runner gives `stop` a bounded time, and a second Ctrl-C leaves at once).
    // A prep still under way (Ctrl-C during a relaunch) ends first, and none starts after.
    await this.setup.prep.close()
    const { platform, device, saved, left } = this.setup
    await restore(platform, device, saved, left).catch((e: unknown) => {
      this.setup.log(`The device could not be restored: ${firstLine(e)}`)
    })
    await maestro?.close()
    // The copies of uploaded files: nothing reads them after the run, and they can be large.
    await rm(join(this.setup.runDir, 'media'), { recursive: true, force: true }).catch(
      (e: unknown) => this.setup.log(`media/ could not be removed: ${firstLine(e)}`),
    )
    // What the run put in the simulator's On My iPhone goes when the session ends.
    const stayed: string[] = []
    for (const file of this.placed.splice(0))
      await rm(file, { force: true }).catch((e: unknown) => {
        stayed.push(file)
        this.setup.log(`${file} could not be removed from On My iPhone: ${firstLine(e)}`)
      })
    this.placed.push(...stayed)
    // So do the photos and files it put on the Android device, each with its media library row.
    const kept: { folder: Folder; name: string }[] = []
    for (const { folder, name } of this.onDevice.splice(0)) {
      const command = removeCommand(folder, name)
      if (command === undefined) continue
      await adbShell(device, command).catch((e: unknown) => {
        kept.push({ folder, name })
        this.setup.log(`${name} could not be removed from the device's ${folder}: ${firstLine(e)}`)
      })
    }
    // What could not go stays listed, for the next session on the device to remove.
    this.onDevice.push(...kept)
    this.keepFiles()
    await stopDriver(this.setup.platform, this.setup.device)
      .then((pids) => {
        if (pids.length > 0)
          this.setup.log(`Maestro's driver was still running (pid ${pids.join(', ')}); stopped`)
      })
      .catch((e: unknown) =>
        this.setup.log(`Maestro's driver could not be checked: ${firstLine(e)}`),
      )
  }
}

/**
 * At a session's start: when `file` is there, a run that did not end left files on the device
 * (`PhoneSession.keepFiles`). Each goes, with its media library row on Android, and the file goes
 * when all did. Returns the run log's line, or undefined when there was no file.
 */
export async function removeLeftFiles(
  platform: PhonePlatform,
  device: string,
  file: string,
  shell: (device: string, command: string) => Promise<string> = adbShell,
): Promise<string | undefined> {
  let left: { android?: { folder: Folder; name: string }[]; ios?: string[] }
  try {
    left = JSON.parse(readFileSync(file, 'utf8')) as typeof left
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    rmSync(file, { force: true })
    return `${file}, left by a run that did not end, could not be read; removed`
  }
  const names: string[] = []
  const failed: string[] = []
  if (platform === 'android')
    for (const { folder, name } of left.android ?? []) {
      const command = removeCommand(folder, name)
      if (command === undefined) continue
      await shell(device, command).then(
        () => names.push(`${folder}/${name}`),
        () => failed.push(`${folder}/${name}`),
      )
    }
  else
    for (const path of left.ios ?? [])
      await rm(path, { force: true }).then(
        () => names.push(basename(path)),
        () => failed.push(basename(path)),
      )
  if (failed.length === 0) rmSync(file, { force: true })
  return failed.length === 0
    ? `a run that did not end left files on the device; removed ${names.join(', ') || 'none'}`
    : `a run that did not end left files on the device; removed ${names.join(', ') || 'none'}, could not remove ${failed.join(', ')} (${file} keeps them)`
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Whether two files hold the same bytes; false when either cannot be read. */
async function sameBytes(a: string, b: string): Promise<boolean> {
  try {
    const [x, y] = await Promise.all([readFile(a), readFile(b)])
    return x.equals(y)
  } catch {
    return false
  }
}

/** `read` of the screen's answer; undefined when there is none or it is not what was expected. */
function readable<T>(raw: string | null, read: (raw: string) => T): T | undefined {
  if (raw === null) return undefined
  try {
    return read(raw)
  } catch {
    return undefined
  }
}

/** `${name}` in every string of the step, from `values`; unknown names stay as they are. */
function fill<T>(value: T, values: Record<string, string>): T {
  if (typeof value === 'string') {
    return value.replace(
      /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g,
      (m, name: string) => values[name] ?? m,
    ) as T
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, values)) as T
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, values)])) as T
  }
  return value
}
