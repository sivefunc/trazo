# Speed: profiles, shortcuts and quiet devices

Status: design, 2026-12-10. Extends `design.md` (6.2 format, 6.3 providers, 6.4 runner).

## 1. Why

On a full app (17 flows, one app on iOS, Android and the web, plus a staff site), a full round took
about 10 minutes on the web, 20 on iOS and 22 on Android. Measured on the store of those rounds:

- **Repeated sign-in.** 7 of the 17 flows start with `from:` another flow, which re-runs that flow's steps up
  to the screen. Most of the others sign in through the same 4 screens with steps of their own. In a full iOS
  round (16 flows, 25 min), 12 % of the step time was in steps inherited through `from:`/`use:`, and 26 %
  (6.6 min) in the 4 sign-in screens.
- **Each phone step has a floor.** On iOS, a Maestro `run` call with one tap took 2.1 s at least (median
  2.8 s, 106 calls). Per touch, Maestro's iOS driver read the view hierarchy about 7 times and asked "is the
  screen static?" 6 times. Trazo itself spent about 1.1 s per step outside Maestro (arrival check, still-screen
  wait, screenshot, store).
- **Waits of the product.** A screen that waited 90 s for a background job the test backend never ran; a
  video that must play to its end (60 s) before a button shows; animations at full length.

A person waits for none of this when they only want to know whether the flows still pass.

## 2. Goals and non-goals

Goals:
- A run can be **fast** without changing what a flow tests: the same flow files, the same captures.
- Every speed-up is **configurable**: a named profile in the config, picked with a CLI flag. A run as a person
  would go through the app is always one flag away.
- **A parent runs once.** N flows that go through the same steps (a sign-in) run those steps in full once per
  run, and take a shortcut the other N-1 times.
- **One flow without its segment:** a person can run one flow and take the shortcut even the first time.

Non-goals:
- Running flows in parallel on several devices (later; one simulator at a time on this machine).
- Snapshots of a whole device. Android emulator snapshots restore RAM too, but whether the Maestro driver's
  connection survives a restore needs a spike, and iOS simulators have no equivalent. Shortcuts (3.2) reach the
  same point on all three platforms.

## 3. Design

### 3.1 Speed profiles

The config gets one optional key:

```yaml
speed:
  default: fast            # the profile a run uses without --speed; `full` when the key is left out
  profiles:
    fast:
      shortcuts: once      # once | always | never (3.2)
      animations: off      # on | off (3.3)
      settle: quick        # normal | quick (3.4)
    alone:
      shortcuts: always
      animations: off
      settle: quick
```

- `full` always exists and cannot be redefined: `shortcuts: never`, `animations: on`, `settle: normal`, which
  is what Trazo does today. A profile names only what it changes; what it leaves out is as in `full`.
- `trazo run --speed <profile>` picks one. The run log's first lines name it with its settings, `--json` has
  `speed`, and the store keeps it on the run (`runs.speed`, NULL for runs before it).
- A profile must not change a screen. A capture that differs between a `full` and a `fast` round is either a
  finding (an animation that used to be caught half way) or a profile bug; the diff and the viewer treat it as
  any other difference.
- `validate` checks the keys and their values, and that `default` names a profile.
- As built: `default` and `profiles` are both optional, and `default: full` is allowed. A profile name is
  kebab-case. A `full:` under `profiles` is an error on its key (`speed-full`), and so is a `default` that names no
  profile (`speed-default`); an unknown key or value is a schema error on its line. `--speed` with an unknown name
  is a usage error that lists the profiles. The run log's first lines are `environment <name>` (with
  environments) and `speed fast: shortcuts once, animations off, settle quick`; the second also goes to stderr
  with the `server` and `session` lines. `--json` has `speed` as the whole profile (`name`, `shortcuts`,
  `animations`, `settle`); `runs.speed` keeps the name, `full` included. A profile does not change the capture's
  profile name (`ios-iphone-17-pro`), so a `full` and a `fast` round are compared screen by screen.

### 3.2 Shortcuts: the parent once, the rest by a shortcut

A flow can stand in for another flow that others pull in with `use:`:

```yaml
name: sign-in-shortcut
shortcut: sign-in            # stands in for `use: sign-in`
steps:
  - on: api
    call: { method: POST, path: /test/session, body: { id: '${id}' } }
    save: { token: { json: token } }
  - on: app
    screen: home
    open: /test/enter?token=${token}
```

- **When it runs.** With `shortcuts: never`, nothing changes. With `once`, the first `use: sign-in` of the run
  runs `sign-in` in full (pass or fail: it is reported like any step) and every later one runs the shortcut.
  With `always`, every one runs the shortcut. A run is one platform, so "first" is per platform.
- **`from:` too.** `from: parent@screen` runs the parent's steps up to the screen. A `use: sign-in` among them
  that is included whole is replaced as above. When the screen is inside `sign-in` (`from: parent@pin`, the
  middle of the sign-in), the steps of `sign-in` up to that screen run, never the shortcut.
- **The same point.** On each platform the shortcut has steps for, its last step names the same screen as the
  last step of `sign-in` on that platform, and its arrival check is that screen's (its own landmarks, else the
  accepted capture's). On a platform where the shortcut has no steps, `sign-in` runs in full, and the run log says
  so once.
- **The same values.** Each value `sign-in` saves must be saved by the shortcut too: the steps after it may read
  it. The values themselves can differ.
- `validate` refuses: a `shortcut:` naming a flow that does not exist, two shortcuts for the same flow, a
  shortcut that pulls in (`use:`, `from:`) the flow it stands in for, a shortcut for a flow that is itself a
  shortcut, a last screen that differs on a platform, and a value the flow saves that the shortcut does not.
  Each error names the flow and the line.
- **Captures.** The shortcut's steps are recorded like the steps of the flow they replace (`steps.flow` is the
  shortcut's name, so the viewer can tell). Its last screen's capture is a capture of that screen like any other.
- **The log**, once per replacement: `use: sign-in through the shortcut sign-in-shortcut (2 steps instead of 5)`,
  and for the full one under `once`: `use: sign-in in full (the first in this run; later ones take sign-in-shortcut)`.
- A shortcut flow can be run by name like any flow: that is how a person checks it still lands on its screen.
- **Refusing it.** A flow that exists to test the full path (a `sign-in-test` that is only `use: sign-in`)
  says so on its step: `shortcuts: never`, the same word and value as the profile key. That `use:` runs
  `sign-in` in full whatever the profile; under `once` it counts as the full run, so later uses take the shortcut.
  The log: `use: sign-in in full (its step says shortcuts: never)`.

  ```yaml
  steps:
    - use: sign-in
      shortcuts: never
  ```
- As built:
  - **"First" is decided when a flow starts.** The runner resolves each flow's steps when the flow starts, with
    one shortcut state for the whole run. Under `once`, the first flow whose steps hold a whole `use: sign-in`
    runs it in full, even when that flow then fails before reaching it (its steps read `not run`); the later
    flows take the shortcut.
  - **What counts as a use.** Only a `use:` that has steps on the run's platform after `only:`. A `from:` cut
    inside `sign-in` is not a use: it does not count as the first. A cut on the last step `sign-in` has on the
    platform (`from: pay@home`, `home` the last screen of `sign-in`) leaves the `use:` whole: it is a use like
    any other, takes the shortcut, counts for `once` and writes the same log lines. Nested `use:` steps are decided from the
    outside in: when the outer one takes its shortcut, the ones inside it are never met.
  - **The log lines** follow the flow's `flow <name>: N steps on <platform>` line. The step counts are of each
    flow on the platform, without shortcuts inside them, and one step reads `1 step`. The line for a platform
    where the shortcut has no steps, once per run: `use: sign-in in full: its shortcut sign-in-shortcut has no
    steps on android`. `--from` and `--to` count the steps as the run resolves them with the profile.
  - **validate.** Every error is on the `shortcut:` line. Two shortcuts for one flow is an error on each,
    naming the other. "Pulls in" follows `from:` and `use:` through every flow they pull in. The last screens are
    compared as `<target>/<screen>` of the last step of each, and the values as the names each one saves, on
    each platform both have steps on.
  - **`shortcuts: never` on a step** is accepted only on a `use:` step and only with `never`: another value is a
    schema error on its line (`schema-enum`), and the key on any other step is one on the key
    (`schema-propertyNames`). It holds only in the flow that is run: a flow that pulls that one in, through
    `from:` (a cut that leaves the `use:` whole) or `use:`, wants to get past the sign-in, not to test it, and
    takes the profile's choice. With no shortcut for the flow, or with the profile's `never`, it changes nothing
    and writes no line.
  - **Not checked:** that the shortcut lists the environments of the flows that use `sign-in` (5, left open).
  - **`needs: [account, pin]`** on a flow lists the values it reads that the flow pulling it in saves: a shared
    sign-in that each caller feeds from its own seeded record. Checked on its own, the flow counts them as saved;
    at each `use:` (and a `from:` through it) the resolved-order check still asks the caller to save them first.
    A shortcut may need only what its flow needs (`shortcut-needs`, on the `needs:` line), since a caller saves
    nothing else. A name no step reads, its own or those it pulls in, is a warning (`needs-unused`). `trazo run`
    refuses a flow with `needs:` before anything starts: "`sign-in` needs `account`, `pin` from a flow that uses
    it; run one of those: pay, send." The list is the flows that pull it in through `use:` or `from:`, going up
    through the ones that have `needs:` themselves; a shortcut is run through the flows that use its flow. So a
    shortcut with `needs:` cannot be run by name, unlike the rule above: it is checked through those flows.

Why `use:` and not `from:`: the flows that sign in differ in what they set up before (each its own seeded
record) and share only the sign-in, which `use:` already expresses. A `from:` gets it for free when its parent
signs in through `use:`.

Why a flow and not a block inside `sign-in`: it is validated, run and diffed like any flow, and the file of
`sign-in` stays what a reader reads to learn how a person signs in.

### 3.3 Quiet devices: animations off

With `animations: off`, the device prep (6.4) also:

- **Android:** sets `window_animation_scale`, `transition_animation_scale` and `animator_duration_scale` to 0
  (`settings put global`), reading each first and putting it back at `stop`, like the other prep settings.
  These are what Android's own test tooling turns off.
- **iOS:** turns on the simulator's Reduce Motion (`defaults write com.apple.Accessibility
  ReduceMotionEnabled -bool YES` through `simctl spawn`), read first and put back at `stop`. Apps and libraries
  that follow the setting shorten or drop their motion; iOS has no switch that ends every animation.
- **Web:** the browser context is created with `reducedMotion: 'reduce'`. Screenshots already run CSS
  animations to their end (6.3).

A run that cannot put these back (a `stop` cut short, a second Ctrl-C, a `kill -9`) leaves a file with the
values from before, and the next session on the device puts them back from it first (as built, below).

As built: the profile reaches the providers as `StartOptions.speed` (`animations` and `settle` only). The
settings are part of the same prep as the status bar: at the session's start, again after every relaunch (keeping
the values from before the first prep), and `stop` puts them back. Android reads each scale with `settings get
global`; `null` is deleted at `stop`. On iOS a `ReduceMotionEnabled` that `defaults read` says "does not exist"
is deleted at `stop`; any other read failure records nothing, so `stop` leaves the key alone (as for the
keyboard key, 6.4). Each flow's relaunch comes after the prep, so the app starts with Reduce Motion on. The web
provider sets `reducedMotion` on every context it creates (at the start and at each relaunch), and the replay
script does the same. Not checked on a device yet: that the iOS 27 simulator's apps follow the key written this
way.

As built, for a run that cannot restore: `stop` puts the settings back first, before it closes Maestro and
stops its driver, since the runner gives `stop` a bounded time and a second Ctrl-C leaves at once. Before its
first change, the prep writes the values from before to `<store>/devices/<platform>-<device>.json`
(`StartOptions.stateDir` is the store), and again each time it saves another; a clean restore deletes the file.
At the start of every session, `full` included, when that file is there, the provider puts the device back from
it before the prep, deletes it and says so in one run log line: `a run that did not end left the device's
settings changed; put back from <file> before this run`. When that restore fails, the file stays and its values
become the session's values from before, so the prep does not read the changed ones and the session's own
`stop` puts them back. The file holds every prep setting, not only the speed ones: the status bar and demo
mode, the error dialogs, the picker's languages and the iOS keyboard key share the same `saved` values. Only a
run with the same store finds the file.

### 3.4 Waits

- **Maestro's own wait after a tap.** After a tap, Maestro waits for the screen to settle. With `settle: quick`,
  the provider writes each `tapOn` with `waitToSettleTimeoutMs: 500` (in Maestro 2.13). Trazo checks the arrival
  itself after the step (6.4), so a tap that did nothing still fails the step.
  - `retryTapIfNoChange` is not written: it is already `false` by default in Maestro 2.13.0 (`Orchestra.kt`,
    line 440), so writing it would change nothing.
  - The effect is small. `waitToSettleTimeoutMs` bounds only Maestro's fallback that compares hierarchies; it
    does not bound the fixed checks before it (on iOS up to 3 s of comparing two screenshots, on Android a 750
    ms window check). It shortens only the settles of a screen that never goes still.
  - As built: every `tapOn` the provider writes gets it, also the «Open in» answer inside `runFlow`, the
    picker's taps and the text form of an `{ id, text }` retry. A bare text selector becomes `{ text }`. The
    replay file is compiled with the same options, so it taps as the run did.
- **Trazo's still-screen wait** stays: it keeps a keyboard or the screen before out of a capture. With
  `settle: quick` the first comparison is with a read made at once, without the first 150 ms pause.
- What a flow waits for with `wait:` is the flow's: no profile shortens it.
- As built: the deep-link guard's still-screen waits (6.4) take the same shorter start.
- As built, corrected 2026-12-10 after the first web runs: «at once» held only where a read is slow. A web page's read
  takes milliseconds, so two reads back to back agreed while a list was still loading; the screenshot, taken a
  moment later, showed the list and the saved tree did not (the diff then reported it removed). Now two reads
  are always 150 ms apart: `settle: quick` waits only what the last read did not already take, which on a phone
  is nothing.

### 3.5 Waits of the product

Some waits are the product's: a video that must play to its end, a screen that waits for a background job, an
animation the app draws itself. Trazo does not reach into the product. The shortcut is where a flow says "the
fast way": its steps can call a test endpoint or open a test-only route with parameters, and the product, in
its test build or test backend only, decides what they do. A wait that comes from the test setup being
different from production (a background worker that does not run) is fixed in the setup, not in a profile.

### 3.6 Fewer Maestro calls per step

Every `run` call costs a fixed time besides its commands: on iOS about 1.3 s after the last request to the device,
which fits Maestro's crash check at the end of each flow (`simctl spawn … log show`; measured on one iOS round and
inferred from Maestro's code, not timed alone). Each call is one flow for
Maestro, so the provider sends a step's commands in as few calls as give the same result. This is not a profile
setting: it holds for every run.

- **`type`.** It taps the field, erases what the field shows, then types. The field used to be read after the
  tap, so a `type` took 3 calls: the tap, the erase, the text (with what followed it). Now the field is read
  before the tap, and the three go in one call. Focusing a field does not change what it shows.
- **`{ id, text }` selectors.** Such a piece used to run in its own call, so that only it was retried with the
  text: 1 call when the id was found, and when it was not, a second call after Maestro's own wait for the id (17
  s). Now, when the screen shows an element with the id, the piece joins the call by the id. Otherwise it runs
  alone as before, the id first, even when the text shows: the element with the id may still be coming, and the
  text may be another element's (a title kept on purpose as a harmless fallback). As built: the text form never
  joins a call; it is only the retry after the id was not found, and the replay file writes it when it was used.
- **Which screen.** The screen read last, until the next `run` call and for 1 s after it was read. The runner
  reads it after every step (the arrival check and the still-screen wait), so a step's first decision reads
  nothing again when it follows at once. As built: steps of other targets (`api`, a site) can run for minutes
  between that read and the next phone step, so a read older than 1 s is made again. After a call inside the
  step, the screen is read again: an earlier action may have changed it.
- **`open:` on iOS.** iOS can ask «Open in "<app>"?» after `openLink`. The answer used to go in the same call as a
  `runFlow` with `when: visible`, and in Maestro 2.13 such a condition waits up to `optionalLookupTimeoutMs` (7 s)
  less the time since the last mutating command (`Orchestra.kt`, `evaluateCondition`), so the full 7 s after
  `openLink`. On one iOS round every link step took one call of about 9.8 s: the alert was not there. As built:
  `openLink` goes alone; then the provider reads the screen every 200 ms for up to 2 s for the question, and
  only when it shows does the tap on «Open|Abrir» join the next call. When a read fails, the step falls back to
  the `runFlow` form, so the app is never left behind the alert. An alert that comes after 2 s is not answered.
  The replay file keeps the `runFlow` form: it cannot read the screen, and it is not timed.
- **A tap after typing.** As built 2026-12-10, after the first device rounds of a later product: with `type`
  and the next tap in one call, the tap was aimed from a read made before the keyboard was up. On the iOS 27.2
  simulator the app moved its button above the keyboard late, and the tap landed where the button had been, on
  the keyboard's «0» key, so the field got one more digit (also with the `full` profile). Now, after a piece that
  types, the next piece that touches an element (tap, long press, type, an element swipe; not `back`) first
  reads the screen and, while that element's center is inside the keyboard, reads it again every 250 ms, for up
  to 5 s; then the step fails, naming the element as still under the keyboard. It costs a screen read and one
  more `run` call per typed field followed by a touch, since the text goes alone and the touch after it: on the
  iOS simulator a sign-in's PIN step went from 7.1 to 7.2 s to 8.1 to 8.6 s, on the Android emulator from 8.2 s to
  8.4 to 8.8 s. The keyboard is the box around the innermost nodes of its window: on Android the input
  method's ids (`<package>.inputmethod…:` or `honeyboard`, and `android:id/input_method_*`, the navigation bar
  under it), on iOS `inputView` and `UIKeyboardLayout…`. Corrected the same day: on the Android API 36 emulator
  `android:id/inputArea` and the frame under it are as tall as the screen, so the first version took every
  element for covered and failed 3 flows of a round; an `inputArea` with nothing inside counts as no keyboard.
  As built later the same day: any innermost keyboard node taller than half the screen (the tree's lowest edge)
  counts for nothing, so the full-screen frame with no keys, as the keyboard comes in or goes out, no longer
  makes the box the whole screen (not seen on a device; every stored Android tree gave the keys' box). Each box
  is not tested on its own, since a tap between two keys would count as clear. A small stray node away from the
  keys still stretches the box.
  An element the screen does not show is left to Maestro's own wait, as before. As built later the same day: the
  mark that text was typed lives on the session, not the step, so a `type` that ends a step (a `capture: false`
  step has no screen read after it) still checks the next step's first touch. It clears when a touch is checked
  or the app relaunches, not on the runner's read after a captured step: the screen is still then, but the
  keyboard is up, and the check reuses that read when it is under 1 s old.
- **Unchanged.** An upload's pieces (the Android picker's wait, putting a file in On My iPhone, a pick with its
  hint), `expect: text` (read from the tree) and a piece whose screen cannot be read keep their own calls.
- **Errors.** A call that holds one action's commands fails with that action's name (`Action 2, type #name:
  …`); a call that holds several says `The step: …`, with Maestro's message.
- **What this can miss.** A field that shows another text once focused, or a screen that changes by itself
  within the second after the read. Erasing more than the field holds is harmless; fewer would leave text.

### 3.7 Reset in place between flows

Each flow starts with the app fresh: on a phone, Maestro's `launchApp` with `clearState`, which ends the process,
wipes the app's data and starts it again (measured at a median of 4.4 s on an iOS simulator and 2.6 s on an
Android emulator, one per flow). An app's test build can do the same from inside, without ending the process:

```yaml
speed:
  profiles:
    fast: { start: reset }   # relaunch (the default, and `full`) | reset
targets:
  mobile:
    kind: app
    scheme: example
    resetLink: /test/reset   # app only; opened through the scheme
```

- The link's page shows an element with the id `trazo-reset`, then empties what the app keeps (its storage, its
  databases and files, keychain items, notifications, caches) and reloads the app's code, landing where a fresh
  start lands. The page must stay on the screen for about 2 s: Trazo reads the screen to see it, and a read through Maestro takes
  up to 1 s on Android. The reloaded
  app goes to its first page, not to the link the process started with (`+native-intent` in an Expo Router app).
- With `start: reset`, a flow is reset in place only when it and the flow before on the same app both start
  as the provider's default (no `permissions:`, no `fontScale`) and the flow before passed. Anything else
  relaunches: a permission answered or a text size set stays with the process, and a failed flow may have left
  the app anywhere.
- `after: relaunch` on a flow makes the flow after it relaunch, also with `start: reset`: for a flow that changes what
  the system keeps for the app, such as a permission answered in a system dialog (iOS notifications granted in a flow
  stayed granted after the reset, and the next flow's app skipped its own invitation, 18-dic). A flow that uses it
  inherits it.
- The Maestro provider opens the link straight through the device (`xcrun simctl openurl`, `adb shell am start`):
  with the app in front, iOS does not ask «Open in …?». It waits up to 3 s for `trazo-reset` to show and 10 s for
  it to go. When it does not show (the app was not in front, the link went nowhere), the flow relaunches as
  before and the run log says why. `resetKeychain` still wipes the simulator's keychain first.
- The replay file keeps a `launchApp` for each flow: run by hand with Maestro alone, it starts each flow as a
  relaunch does.
- What the reset leaves is the app's to prove: a round with `start: reset` must give the same captures as one
  without. A capture that differs is a finding, as in 3.1.

### 3.8 A helper inside the app (`drive: agent`, the default)

Maestro drives the app from outside: to know that a tap landed it compares screenshots, and to find a button it
reads the whole accessibility tree. The app's own code knows both at once.

- The helper ships in the published package as `@sivefunc/trazo/agent` (in this repository its source is
  `packages/agent-react-native`): its TypeScript source, which the app's Metro bundles, with React and React Native
  as the app's own (optional peers). It goes in a React Native app's test build only. Metro does not leave it out
  of other builds by itself: the app adds a resolver in `metro.config.js` that answers an empty module outside the
  test build ([getting started](../getting-started.md#the-helper-inside-a-react-native-app), and the sample app's
  `metro.config.js`); without it, a build that imports the helper carries it, inert unless started. The app's entry calls
  `startTrazoAgent({ url: 'http://127.0.0.1:8735' })` before its first import; a build that only imports it is
  unchanged. It reads React's committed tree through the developer-tools hook (release builds call it too),
  measures each native view through React Native's DOM module, and answers Trazo's commands over HTTP: the app
  asks `GET /agent/next` (held up to 20 s) and posts `POST /agent/result`, so the phone opens no port; an
  Android emulator reaches the computer through `adb reverse`.
- `tap` presses where a finger at the element's center lands: the element must be on top there (a covered one
  fails, naming what covers it; under the keyboard too), and the press goes to the nearest `onPress` up from
  there, as React Native's responder bubbles. No `onPress` (a gesture handler, a native control): the device taps
  it through Maestro. `type` takes a field on top at its center, focuses it and hands the text, cut to its
  `maxLength`, to the native field's `onChange`. A child outside a parent with `overflow: hidden` takes no press.
- The tree leaves out the screens of a native stack under its top one (they stay mounted at full size) except
  under a transparent modal, as the system's accessibility tree does. A native alert is not in React's tree: the
  helper wraps `Alert.alert` and `Alert.prompt` to count those up, and while one is, `tree`, `tap` and `type`
  answer `native`, so Trazo reads, taps and checks through Maestro.
- `tree` answers once the app is idle (no request in flight, no timer under 1 s (React Native 0.88 has no `InteractionManager` in release builds),
  the tree the same a frame apart, on iOS no animated `Modal` coming in or going out), up to 3 s. Animations run by the native side are not seen; the screenshot is
  still the device's.
- With `TRAZO_DRIVE=agent` the Maestro provider wraps its session: taps, typing, waits and expectations go to
  the helper; links, relaunches and resets, system dialogs (an id with `:` or `/`), pickers, the camera,
  notifications, the back key and screenshots stay with Maestro. After such a native moment the screen is read
  through Maestro until the next action the helper does. After a relaunch or reset the helper's hello (a new id
  per start of the app's code) says it is there; without it the flow goes through Maestro alone. A start that
  a later one replaced (a copy of the app another run left running) is answered 410 and does not take the link
  back; it says hello again 5 s later, for a later run's server. The helper keeps a result until Trazo has it.
  A second phone target in the same run finds the port taken and goes through Maestro alone.
- Speed-ups measured on 17-dic (three flows, against Maestro with the same build: −17 % on the iPhone, −19 % on
  Android), and after them: the session says `stillTree` while the helper drives, so the runner reads the screen
  once instead of reading again to compare; a capture waits for two equal device screenshots only when a screen
  or a modal came or went since the last capture (what the native side slides: a screen caught half way on
  Android), else it takes one; `open:` goes straight through the device with the app in front, the helper's
  screen confirming it arrived (Maestro looks for «Open in …?» only when it did not); every helper call and
  every capture wait is in the run log (`agent tree 12 ms`, `still 2 shots 640 ms`).
- With the helper, `start: reset` is confirmed by the reloaded app's hello (a new start of its code, which wipes
  what the app keeps before anything of it runs) instead of reading the screen for `trazo-reset`; no hello within
  10 s: the relaunch, as before.
- What the trial does not prove: a press through `onPress` skips the native touch path (a ripple, a native
  button's own handling), and typing into a field the app does not control leaves the field's native text empty.

### 3.8.1 The same captures as Maestro

The first full rounds with the helper (18-dic) differed from Maestro on screens after typing: a few pixels of scroll
on iOS (up to 15.7 % of a screen with large text) and, on Android, no keyboard. Each cause was measured on the
device before it was changed; with all three below, the captures of those flows are the same bytes as Maestro's or
differ as two Maestro rounds differ between themselves.

- **The app settles after each action.** Maestro waits for a still screen after every command; the helper answered
  as soon as it pressed. The next action, or Maestro's own `scroll: {to}` in the same step, then ran while the
  keyboard slid or before the press's request had started. Now a tap or typing waits until the app has been quiet
  for 6 frames in a row (no requests, no short timers, the same tree) and the keyboard is not between its `will` and
  `did` events, up to 3 s. Typing also waits for the keyboard to start coming up.
- **What the native side animates stops before the device acts.** A keyboard-aware scroll view moves its spacer on
  the UI thread, which React's layout does not show. When the device acts right after the helper in the same step,
  two equal screenshots come first.
- **An image new on the screen, or showing something else, waits for two equal screenshots.** It decodes on the
  native side after React laid it out: a photo was captured blank. The helper marks image views with a hash of what
  they show.
- **An upload does not hold a read.** The helper waits for requests in flight; a file upload ran to its end before a
  capture meant to show it going. A request whose body is not text no longer counts.
- **A finger puts the field in focus.** From code (`focus()`) the keyboard-aware scroll view lifted the screen 7 px
  less on iOS (the caret went elsewhere), and Android's keyboard did not come up. Typing now starts with a device
  tap on the field, as Maestro's typing does; the text still goes in through the field's `onChange`.

### 3.10 Every speed-up, its default and how to change it

A profile names what it changes; the rest is as in `full`. An environment variable changes one key for one run,
whatever the profile says (a value the key does not take is a usage error).

| Key | Values (default first) | Variable | What it does | Why the default |
| --- | --- | --- | --- | --- |
| `shortcuts` | `never`, `once`, `always` | – | `use:` takes the flow's shortcut (3.2) | the full path is what a person does |
| `animations` | `on`, `off` | – | device animations off (3.3) | `full` changes nothing on the device |
| `settle` | `normal`, `quick` | – | shorter waits after a tap (3.4) | as above |
| `start` | `relaunch`, `reset` | `TRAZO_START` | the app wiped in place between flows that start alike (3.7) | measured: −1 % of an Android round (a reset cost what a relaunch costs, 2.3 s), and it keeps what the system holds for the app (a permission answered in a flow) |
| `drive` | `agent`, `maestro` | `TRAZO_DRIVE` | the helper in the app's test build taps, types and reads (3.8); `maestro` turns it off | the same captures as Maestro (3.8.1), and full rounds of 58 flows went 62.6 → 47.7 min on an iPhone simulator and 54.3 → 33.2 min on an Android emulator, 58/58 in one round each; a build without the helper goes through Maestro after one 20 s wait for its hello, and the log says so |
| `stillShots` | `changed`, `always` | `TRAZO_STILL_SHOTS` | with `drive: agent`, two equal screenshots only after a push or pop in a stack, a modal or the keyboard, and not after a push or modal the helper saw still for 700 ms; `always`: every capture | a tab switch is not slid by JS tabs; `always` for an app whose tabs animate |
| `captureSave` | `background`, `inline` | `TRAZO_CAPTURE_SAVE` | a step goes on while its screenshot is written as lossless WebP; the run waits for them at its end | the encode of an iPhone screenshot took ~1 s and changes no capture; `inline` writes each before the next step |

## 4. What is measured before and after

A round of all flows per platform, `full` and `fast`, same commits, same machine. Per platform: minutes, steps,
the share of inherited and sign-in steps, Maestro `run` calls and their median, and the captures that differ
between the two rounds (each one a finding or explained).

## 5. Left open

- Snapshots of a device's state (Android emulator snapshots; the iOS app container) for points no shortcut can
  reach, after a spike shows the Maestro driver survives a restore.
- Parallel runs on several simulators.
- `validate` checking that a shortcut lists the environments of the flows that use its flow (3.2): today a run
  on an environment the shortcut does not list still takes it.
