// A plain Maestro flow with every step as it ran, for `maestro test` by hand. Steps arrive with
// their values filled in. Each flow starts with a fresh app. A piece that passed through the text
// of an `{ id, text }` selector is written in its text form, as it ran.

import { basename } from 'node:path'
import { type Action, type FlowPermissions, type ResolvedStep, uploadPath } from '@trazo/format'
import {
  type Command,
  type CompileContext,
  commandsYaml,
  compileStep,
  DOWNLOAD,
  ERASE_CHARACTERS,
  escapeRegExp,
  eraseText,
  flowYaml,
  isPhoto,
  label,
  launchApp,
  type Piece,
} from './compile.ts'
import { filesGroupsCommand, keychainReset, LOCAL_STORAGE_GROUP } from './device.ts'

/**
 * Above the commands of a step with `capture: false`: the run read and kept nothing of its screen,
 * but `maestro test` keeps a failed command's screenshot and tree (spec 6.4).
 */
export const UNKEPT =
  "capture: false, the run kept nothing of this step's screen. Run by hand, `maestro test` saves a screenshot and the screen's tree under ~/.maestro/tests when a command fails: after a failed run, delete that run's folder."

/** For a step, the pieces (by index) that ran in their text form; none when left out. */
export type UsedText = (step: ResolvedStep) => ReadonlySet<number> | undefined

export function replayFlow(
  appId: string,
  flows: ResolvedStep[][],
  ctx: CompileContext,
  usedText: UsedText = () => undefined,
  /** The simulator whose keychain the run wiped before each flow (`resetKeychain`), to say so. */
  keychain?: string,
  /** The device the run used, for the commands the replay file says to run first. */
  device = '<udid>',
  /** Each flow's permissions, as its relaunch got them; a flow left out gets the default. */
  permissions: readonly FlowPermissions[] = [],
  /** Each flow's text size command (`fontScale`), as its relaunch set it; undefined: the device's own. */
  textSizes: readonly (string | undefined)[] = [],
): string {
  // The commands in runs of steps; a step with `capture: false` is a run of its own, with a
  // comment above it.
  const chunks: { comment?: string; commands: Command[] }[] = [{ commands: [] }]
  const cut = (comment?: string) =>
    chunks.push(comment === undefined ? { commands: [] } : { comment, commands: [] })
  const add = (...c: Command[]) => chunks.at(-1)?.commands.push(...c)
  for (const [i, steps] of flows.entries()) {
    const size = textSizes[i]
    // Maestro cannot set the system text size: the run set it before the app started.
    if (steps.length > 0 && size !== undefined)
      cut(
        `the flow below ran with the system text size set (fontScale): before running it by hand, run \`${size}\`, and put the device's own size back after.`,
      )
    if (steps.length > 0) add(launchApp(appId, ctx.platform, permissions[i]))
    for (const step of steps) {
      let pieces: ReturnType<typeof compileStep>
      try {
        pieces = compileStep(step, ctx)
      } catch {
        continue // validate keeps unsupported actions out; nothing to replay
      }
      const unkept = step.capture === false
      if (unkept) cut(`${step.flow}, step ${step.index}: ${UNKEPT}`)
      const text = usedText(step)
      for (const [i, p] of pieces.entries()) {
        if (p.kind === 'run') add(...(text?.has(i) && p.fallback ? p.fallback : p.commands))
        // Waiting for the photo in the picker needs the photo library, which Maestro cannot read.
        else if (p.kind === 'picker') continue
        // Putting the file in On My iPhone (iOS) or in Download (Android) is said at the top;
        // Android's wait for the library needs `adb`, and the pick waits for the file instead.
        else if (p.kind === 'place') continue
        // The run held the element's middle for `hold` ms, found by reading the screen; Maestro alone
        // holds an element only with `longPressOn`, 3 s.
        else if (p.kind === 'hold') {
          cut(
            `${step.flow}, step ${step.index}: here the run held ${label(p.of)} for ${p.ms} ms (a swipe from its middle to its middle, found by reading the screen); this file holds it with longPressOn, 3 s.`,
          )
          add(...p.commands)
          cut()
        }
        // The run erased what the tree showed in the field; a file run by hand cannot read it.
        else if (p.kind === 'erase') add(eraseText(ERASE_CHARACTERS))
        // The run read the screen for «Open in …?»; a file run by hand answers it with Maestro's
        // own condition, which waits up to 7 s when the alert does not show. A replay is not timed.
        else if (p.kind === 'openIn') add(...p.commands)
        // Maestro's stopApp is `am force-stop` on Android, and its launchApp sets every permission:
        // the run ended and started the app itself, as said where it did.
        else if (p.kind === 'cold') {
          cut(`${step.flow}, step ${step.index}: ${restarted(p, appId, ctx.platform, device)}`)
          add(...p.commands)
          cut()
        }
        // Maestro alone cannot deliver a notification, nor open Android's shade: said where it was.
        else if (p.kind === 'notify') {
          cut(`${step.flow}, step ${step.index}: ${notified(p, appId, ctx.platform, device)}`)
          cut()
        } else if (p.kind === 'tapNotification') {
          cut(`${step.flow}, step ${step.index}: ${tapped(p, ctx.platform, device)}`)
          add(...p.commands)
          cut()
        }
        // `expect.text` is read from the tree by the provider; Maestro checks the text is shown.
        else
          add({
            extendedWaitUntil: {
              visible: p.equals.length > 0 ? escapeRegExp(p.equals) : '.*',
              timeout: p.timeout,
            },
          })
      }
      if (unkept) cut()
    }
  }
  const uploads = flows
    .flat()
    .flatMap((s) => s.do ?? [])
    .filter(
      (a): a is Extract<Action, { upload: unknown }> => typeof a === 'object' && 'upload' in a,
    )
  const photos = uploads.some((a) => a.upload.picker !== 'files')
  const files = [
    ...new Set(
      uploads
        .filter((a) => a.upload.picker === 'files')
        .map((a) => uploadPath(ctx.configDir ?? '.', a.upload.file)),
    ),
  ]
  // The run added a fresh copy of each file; a file added again by hand keeps its own date.
  let note =
    photos && ctx.platform === 'ios'
      ? '# The photo picker takes the newest photo, and the simulator dates a photo by its file:\n# before running this by hand, copy each addMedia file to a new file and point addMedia at it.\n'
      : ''
  // The run copied each file into the simulator's On My iPhone, and removed it after.
  if (files.length > 0 && ctx.platform === 'ios')
    note += [
      "# The Files picker picks each file below by its name in the simulator's On My iPhone: before",
      '# running this by hand, copy them there (and remove them after):',
      `#   dir="$(xcrun ${filesGroupsCommand(device).join(' ')} | awk -F '\\t' '$1 == "${LOCAL_STORAGE_GROUP}" { print $2 }')/File Provider Storage"`,
      ...files.map((f) => `#   cp ${shellQuote(f)} "$dir/"`),
      '',
    ].join('\n')
  // The run pushed each file that is not a photo to the device's Download, scanned it, and
  // removed it after.
  const pushed = ctx.platform === 'android' ? files.filter((f) => !isPhoto(f)) : []
  if (pushed.length > 0)
    note += [
      '# The Files picker picks each file below by its name in its Recent files: before running this by',
      "# hand, push them to the device's Download folder and scan them (and remove them after):",
      ...pushed.flatMap((f) => {
        const to = `${DOWNLOAD}/${basename(f)}`
        const scan = `content call --uri content://media --method scan_file --arg "$(realpath ${shellQuote(to)})"`
        return [
          `#   adb -s ${device} push ${shellQuote(f)} ${shellQuote(to)}`,
          `#   adb -s ${device} shell ${shellQuote(scan)}`,
        ]
      }),
      '',
    ].join('\n')
  // Maestro cannot wipe the keychain; the run did it with simctl before each flow.
  const reset = keychain
    ? `# Before each flow the run wiped the simulator's whole keychain (resetKeychain), not only the app's:\n#   xcrun ${keychainReset(keychain).join(' ')}\n`
    : ''
  // A secret reaches the replay hidden as `<secret NAME>`; Maestro reads `${NAME}` from `-e NAME=…`.
  const body = chunks
    .map((c) => `${c.comment === undefined ? '' : `# ${c.comment}\n`}${commandsYaml(c.commands)}`)
    .join('')
  const yaml = `${flowYaml(appId, [])}${body}`.replace(
    /<secret ([A-Za-z_][A-Za-z0-9_]*)>/g,
    '$${$1}',
  )
  const names = [...new Set([...yaml.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1]))]
  const secrets = names.length
    ? `# Typed secrets come from the environment, as in the run: maestro test ${names.map((n) => `-e ${n}=…`).join(' ')} <this file>\n`
    : ''
  return `${reset}${note}${secrets}${yaml}`
}

/** What the run did for `notify`, which Maestro cannot do: a comment where it did it. */
function notified(
  p: Extract<Piece, { kind: 'notify' }>,
  appId: string,
  platform: CompileContext['platform'],
  device: string,
): string {
  if (platform === 'ios')
    return `here the run ${p.app === 'background' ? 'pressed the home key' : `closed the app (xcrun simctl terminate ${device} ${appId})`} and delivered a notification (xcrun simctl push ${device} ${appId} <payload file>), which Maestro cannot: this file does not deliver it.`
  return `here the run opened the app's notification link (it posts the notification), pressed the home key, waited until \`dumpsys notification\` showed it${p.app === 'closed' ? ` and ended the app's process (adb -s ${device} shell am kill ${appId}; never am force-stop, which removes its notifications)` : ''}. Maestro cannot wait for the notification: this file does not deliver it.`
}

/** What the run did for `restart` and `link`, which Maestro's commands after the comment come near. */
function restarted(
  p: Extract<Piece, { kind: 'cold' }>,
  appId: string,
  platform: CompileContext['platform'],
  device: string,
): string {
  const closed =
    platform === 'ios'
      ? `closed the app (xcrun simctl terminate ${device} ${appId})`
      : `pressed the home key and ended the app's process (adb -s ${device} shell am kill ${appId}; am force-stop only when that failed)`
  const started =
    p.link !== undefined
      ? `opened ${p.link}`
      : platform === 'ios'
        ? `started it (xcrun simctl launch ${device} ${appId})`
        : `started it (adb -s ${device} shell am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n <its launcher activity>)`
  const near =
    p.link !== undefined
      ? platform === 'android'
        ? ' stopApp below is am force-stop, which also removes the notifications.'
        : ''
      : platform === 'android'
        ? ' stopApp below is am force-stop, which also removes the notifications, and launchApp gives the app every permission, which the run did not.'
        : ' launchApp below gives the app every permission, which the run did not.'
  return `here the run ${closed}, its data kept, then ${started}.${near}`
}

/** What the run did for `tapNotification` besides its Maestro commands, which follow the comment. */
function tapped(
  p: Extract<Piece, { kind: 'tapNotification' }>,
  platform: CompileContext['platform'],
  device: string,
): string {
  return platform === 'ios'
    ? `here the run tapped the banner of the notification "${p.text}" by its place, right after the push: run by hand, the banner is likely gone.`
    : `here the run opened the notification shade (adb -s ${device} shell cmd statusbar expand-notifications) and tapped the notification "${p.text}".`
}

/** A path as one argument for a POSIX shell. */
const shellQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`
