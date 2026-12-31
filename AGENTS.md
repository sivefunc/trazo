# Engineering rules

These apply to every change, human or agent. The design is in `docs/design/` ("the
spec" in code comments is `docs/design/design.md`, "the speed spec" `speed.md`). Read the section
you touch before changing it.

## Rules

- **Less is more.** Smallest format and API that cover the flows. No option without a real use.
  No dependency the code can do without; add one only with a stated reason.
- **Providers only.** Trazo's core never calls Maestro or Playwright directly; only providers do
  (spec 6.3).
- **The sample stays plain.** Core components and plain HTML, no UI kit. A reader understands any
  screen of `examples/requests/` in one read.
- **No password fields.** PINs in the sample are plain numeric text fields, in the app and on the
  sites. Focusing a password field from automation can turn on the operating system's secure
  input mode and block the machine's window manager. For products that have one, the web
  provider never focuses it (spec 6.3); no code path, test or replay file may `fill`, click,
  focus or press keys in an `<input type="password">`.
- **No PII, ever.** No real ID cards, faces, names, addresses or photos of people in the repo,
  fixtures or screenshots. Fixtures are synthetic.
- **Neutral, factual wording.** The repo is public: no people's names, internal project names or
  private paths, and no quoting of private conversations. Other software is described by facts,
  never disparaged.
- **Tests where a defect would be silent:** compiling flows, diffs, state machines, the test clock.
  No test ceremony beyond that.
- **Commits** follow Conventional Commits.

## Runtime

- Node 26 or newer runs the `.ts` files directly (type stripping). Library, and API code use
  erasable TypeScript only: no `enum`, no `namespace`, no constructor parameter properties.
  Imports between `.ts` files carry the `.ts` extension. The one exception is an app's import of a module with
  per-platform files (`./src/helper` in the sample's `index.ts`): Metro picks `helper.native.ts` or `helper.ts` by
  platform, and an extension would pin one.
- Bun manages the workspaces (`bun install`). Expo packages are added with `bunx expo install` so
  their versions match the SDK.
- Native builds are local (`bunx expo run:ios`, `bunx expo run:android`), never a cloud build
  service.
- One simulator or emulator at a time. Shut down what you started (by PID or udid), with the
  Metro, API and browser processes you started.

## Commands

| Command                                                   | What it does                                             |
| --------------------------------------------------------- | -------------------------------------------------------- |
| `bun run fmt` / `fmt:check`                               | Format TS, JSON, Markdown (`bun fmt`)                    |
| `bun run lint`                                            | Biome, lint only                                         |
| `bun run test`                                            | Every package's tests, the sample API's and its history  |
| `bun run api`                                             | The sample API and both sites on `http://127.0.0.1:4010` |
| `bunx tsc --noEmit` (in `examples/requests/mobile`)       | Type check the sample app                                |
| `bunx expo export -p web` (in `examples/requests/mobile`) | Build the app's web version into `dist/`                 |
| `bun run build:ios` (in `examples/requests/mobile`)       | Build the sample app for the simulator (minutes)         |
| `bun run build:android` (in `examples/requests/mobile`)   | Build its Android `.apk`; needs `ANDROID_HOME`           |

## The published package

People install one package, `@sivefunc/trazo` (npm refuses `trazo`: too close to `taze`); its command is
`trazo`. Its source is `packages/cli`; the other packages are private
and are compiled into it, because Node does not run `.ts` files under `node_modules`.

1. Set the version in `packages/cli/package.json`.
2. `bun run build` in `packages/cli` writes the whole package in `packages/cli/dist/`: one
   `main.js`, the viewer, the schemas, the guides and a `package.json` of its own, which lists only
   what `main.js` imports.
3. Try it as a stranger: `bun pm pack` in `dist/`, then in an app outside this repository
   `bun add -d <the .tgz>`, `bunx trazo init` and a run.
4. `npm publish packages/cli/dist`. Only the maintainer does.

A file the code reads at runtime (`schema.sql`, the viewer) must also be copied by
`packages/cli/scripts/build.ts`: the run from source does not show that it is missing.

The helper an app starts in its test build is the subpath `@sivefunc/trazo/agent`: the build copies
`packages/agent-react-native/src` into `dist/agent/` as source (the app's Metro bundles it; a bundler here would
hide its `require('react-native')` from Metro) and writes its declaration file. React and React Native are optional
peers. In this repository `packages/cli/agent/index.ts` re-exports the helper package, so the sample app imports it
by the published name.

## Gotchas

Seen while building and testing Trazo. Each says what happens and what Trazo does about it; the
spec section has the detail.

Phones (spec 6.3, 6.4):

- Maestro matches `text` and `id` as a regular expression on the whole value, ignoring case.
  Trazo escapes both; a hand-written Maestro selector must escape `(`, `$`, `+` and the like.
- A capture can land mid-transition (the screen before still sliding out, a keyboard rising).
  Trazo waits for two equal tree reads in a row, up to 3 s, before the screenshot.
- An app moves a button above the keyboard on its own clock, late under load: a tap right after
  typing landed on the keyboard's 0 key and typed it. After `type`, a tap waits until the screen
  shows its element clear of the keyboard (up to 5 s; then the step fails naming it), also when that tap
  comes in a later step; a relaunch clears it. It costs a
  screen read and one more `run` call per typed field that a tap follows: the text goes alone, then
  the tap (about 1 s on the iOS simulator). The keyboard is the box around its innermost
  nodes: on Android `android:id/inputArea` is as tall as the screen, and counting it made every tap
  after typing fail (`tree.ts`, `underKeyboard`). An innermost node taller than half the screen is
  left out.
- iOS takes no `deny` for location: Maestro 2.13 throws on it, so `location: deny` is sent to
  `xcrun simctl privacy` as `never` (and `allow` as `always`).
- Stopping a run with Ctrl-C used to leave Maestro's driver running (the iOS test runner, the
  Android driver app). `stop` now stops it; check `pgrep -fl maestro` after a cut run.
- Device prep changes device settings (status bar, error dialogs, the picker's language, with
  `animations: off` (speed spec 3.3) Android's animation scales and iOS Reduce Motion, and a flow's
  `fontScale` the system text size) and `stop`
  puts them back first, before it closes Maestro; the prep runs again after every relaunch and keeps
  the values from before its first run. While they are changed, those values are also in
  `<store>/devices/<platform>-<device>.json`: a run that cannot restore (a `stop` cut short, a second
  Ctrl-C, a `kill -9`) leaves the file, and the next session on that device, whatever its profile,
  puts the device back from it first and says so in the run log. Only a run with the same store sees
  the file. By hand on Android: `settings put global window_animation_scale 1`, the same for the
  other two scales (1 is Android's default), `settings delete system font_scale`, and
  `cmd statusbar send-disable-flag none` for the notification icons. On iOS:
  `xcrun simctl spawn <udid> defaults delete com.apple.Accessibility ReduceMotionEnabled`, and
  `xcrun simctl ui <udid> content_size large`.
- Each Maestro `run` call costs about 1.3 s on iOS beyond its commands (it fits Maestro's crash check,
  `simctl … log show`, at the end of every flow; inferred, not timed alone), and `inputText` about 1.2 s
  whatever the text's length. In one full iOS round, 230 calls had a median of 3.08 s. The provider joins a
  step's commands into as few calls as give the same result (speed spec 3.6): before adding a call, see
  whether it can join the one before.
- `waitToSettleTimeoutMs` bounds only Maestro's fallback hierarchy comparison, not the fixed waits before it
  (on iOS up to 3 s comparing two screenshots, on Android 750 ms), and `retryTapIfNoChange` is already
  `false` in 2.13.0. Neither makes a big cut by itself (speed spec 3.4).
- A link opened right after a relaunch can be lost: the app's process is up but its code does not listen yet. On
  Android the VIEW intent reached the activity while the app was still loading its native libraries, and the app
  stayed on its first screen. Before an `open:` that comes right after the flow's relaunch, add a step that waits for
  the app's first screen (its landmarks), then open the link.
- On iOS, Maestro gives a control with a role (a radio, a switch) its state as `text` and `value`
  ("radio button, unchecked") and its name as the accessibility text. The tree names it by the
  accessibility text, so a landmark finds it by what it says.
- Maestro's `take_screenshot` answers a JPEG scaled to 2000 px; Trazo takes screenshots from the
  device itself (`simctl io`, `adb exec-out screencap`) for lossless PNGs.
- A blinking cursor in a focused field changes the pixels between runs. The sample masks the
  Android PIN field after a wrong PIN.
- On iOS, Maestro 2.13 ends every `run` call with an app-crash check (`IOSAppTerminationFinder`:
  `xcrun simctl spawn <udid> log show …`), measured alone at 1.04 to 1.11 s; Android has none. A
  round's iOS time goes with its number of calls: fewer calls is what shortens it (speed spec 3.6).
- On the iOS 27.2 simulator, an app's "open settings" (`UIApplication.openSettingsURLString`)
  opened the Settings list, not the app's page. Others report the same when the app is not listed
  in Settings yet (developer.apple.com/forums/thread/721854); not checked on a device. A flow that
  ends in Settings checks what the simulator shows.
- A freshly booted iOS simulator answers notification-permission queries late (minutes): an app
  that gives up after a few seconds skips its notifications prompt in the first round. Warm the
  simulator up before a round whose screens depend on it.
- A label whose last word wraps out of its box keeps its whole text in the tree: only the
  screenshot shows the word missing. Seen with a synthesized italic on Android (a font loaded
  without its italic face): one word of two drawn in 5 of 10 runs.
- What lies behind a sheet is not in the phone's tree, so a mask by id cannot reach it there (the
  pixels still show it). Mask it with a `rect`, in that platform's tree units, in a step per
  platform.

- The helper drives phones by default (`drive: agent`; `TRAZO_DRIVE=maestro` turns it off). Its captures match
  Maestro's only because it waits as Maestro does: after each action until the app is quiet for 6 frames and the
  keyboard stopped sliding, a still screen before the device acts after it, and a device tap on a field before
  typing (focus from code lifted iOS 7 px less and left Android without a keyboard). Speed spec 3.8.1.
- With `drive: agent` (speed spec 3.8) the helper inside the app reads React's tree. React Native's release
  renderer tells a developer-tools hook about its roots only when the hook exists before the renderer loads, and
  an app's first imports can load it (an image library did): the helper also finds each root from a component
  it wraps around the app (`AppRegistry.setWrapperComponentProvider`), and the app's entry must import the helper
  first. `about` (the probe in the helper) says how many renderers and roots it sees.
- A React Native `Modal` is a native window over the app, wherever it sits in React's tree: the helper hit-tests
  open modals first, and a modal mounted with `visible: false` (iOS keeps it until dismissed) covers nothing.
- iOS loses the close of a `Modal` that it is still bringing in (React Native 0.88, iOS 27.2): an empty window stays over
  the app and takes every touch, and neither React's tree nor `maestro hierarchy` shows why. A finger cannot do it,
  since iOS takes no touches meanwhile; the helper's press could. On iOS it neither presses nor types until an animated
  modal is in (its `onShow`) or out (React Native unmounts it), 1 s at most; a modal the app unmounts at once says
  nothing, and counts as going out for 0.7 s.
- The helper sees what the app's code lays out, not what the native side animates: a screen sliding in was
  captured half way on Android. With `stillShots: changed` a capture waits for two equal screenshots after a push
  or pop in a stack, a modal or the keyboard, unless the helper's read found the tree the same for `SLIDE_MS`
  (700 ms, longer than a slide) after a push or a modal; a simulator screenshot costs ~0.65 s on iOS, ~0.25 s on
  Android.
- A system question over the app (a camera or notification permission) is not in React's tree, and on the iOS
  simulator the camera question does not make the app `inactive`. With the helper, a step's landmarks that the
  app's tree misses get one look through the device (`deviceTree`) before the step fails; after it Maestro reads
  until the app's next action. A question left up when a run stops stays on the simulator across relaunches.
- iOS Fabric takes text into a field from JS only when the event carries the field's own `mostRecentEventCount`:
  with a made-up count the field stayed empty on screen while the app's state had the text.
- A reset in place (`start: reset`) keeps what the system holds for the app: a notification permission granted
  in one flow made the next flow's app skip its own invitation. `after: relaunch` on the granting flow, or no
  reset. On Android the reset cost what a relaunch costs (2.3 s); it is off by default.
- An Android screen read right after a link takes 0.7–1 s (UiAutomator waits for the screen to be idle): a
  page shown for 0.7 s was missed in 30 of 36 resets. Keep a marker Trazo must see on screen for longer than
  a read can take.
  Android:

- The system photo picker has labels and no ids, in its own language. Trazo sets the picker apps
  alone to English for the run (per-app languages, Android 13 and later) and puts them back.
- The Files picker (DocumentsUI) opens on "Recent", which lists the media library's files by
  name (`android:id/title`): the photos in Pictures and the files in Download alike. `addMedia`
  takes only `png`, `jpg`, `jpeg`, `gif` and `mp4`, and Trazo's wait reads the library's images, so
  `upload` with `picker: files` pushes any other file, a video too, to `/sdcard/Download/` and scans
  it (`content call … scan_file`). A file keeps its own name unless the media library or the folder
  already has one by it, in any letter case, or another file of the run took it: then it is
  numbered, `<ms>-<n>.<ext>`. The same document again in the run keeps the name (a photo is
  numbered: `addMedia` would add a second one). `stop` removes
  every file `upload` put on the device (Download and Pictures), with its media row, found by its path
  (`_data`), not its name, and none that was there before; after a `kill -9`, look there for the uploaded files' names.
- A photo added with `addMedia` reaches the picker late, at times more than 15 s: first the photo
  library has to find the file, then the picker's copy of the library has to catch up. Trazo scans
  the file and syncs the picker (`content call … scan_file`, `sync_providers`), then waits until
  the picker shows it first. Picking at once can take an older photo with no error.
- `adb shell` joins its arguments into one string for the device's shell: quote a `--where`
  clause as one argument. `content update` on a photo's `datetaken` exits 0 and changes nothing.
- A permission question's "Don't allow" (API 36) is
  `com.android.permissioncontroller:id/permission_deny_button` the first time the app asks, and
  `com.android.permissioncontroller:id/permission_deny_and_dont_ask_again_button` when it asks again
  after one refusal. A flow that denies twice answers each by its own id.
- On an emulator with Google's "Location Accuracy" off, an app that asks for a precise location
  gets a Google Play services dialog in front of its own screen first. `android:id/button2` is its
  "No thanks".
- `cmd locale set-device-locale` takes `es-ES`, not `es-419`.
- `am force-stop` (Maestro's `stopApp`) also removes the app's notifications. `notify` with
  `app: closed` uses `am kill`, which ends a process in the background and leaves its
  notifications in the shade, and waits until `pidof` prints nothing. Never `force-stop` there.
- On an API 36 emulator, demo mode's `network -e mobile show -e level 4` draws a mobile signal whose
  bars keep changing, and `notifications -e visible false` leaves the notification icons in the status
  bar: the same screen then gives another screenshot, and the store keeps each one. The prep sends
  `mobile hide` and hides the icons with `cmd statusbar send-disable-flag notification-icons`.
- A release build of the sample needs `ANDROID_HOME` set.
- On an API 36 emulator `monkey`, the launcher's stand-in, launched the app and then exited 251
  («SYS_KEYS has no physical keys»), and right after `am kill` it twice launched nothing. A
  relaunch resolves the launcher activity (`cmd package resolve-activity`) and starts it with
  `am start -W` (MAIN, LAUNCHER). Whether the app's process shows up decides, not an exit code.
- A link opened 73 ms after `am kill` never reached the app: its activity was still being torn
  down, and the app started with no link. With `app: closed` the link waits 1.5 s after the
  process is gone (`LINK_AFTER_CLOSE_MS`); a person's link comes long after the system ended the app.
- Expo (SDK 58) drops a link that finds the app closed by the system. The activity comes back with
  the intent it first had and gets the link in `onNewIntent` before Expo is ready
  (`ReactActivityDelegateWrapper.onNewIntent` returns early), so an app first opened from its icon
  starts on its first page. A person meets it too. The sample's `plugins/link-when-closed.js` keeps
  the link with `setIntent`; a fresh task (`am force-stop` first) hides the defect.
- The photo picker lists photos («Photo taken on …») and videos («Video taken on … with
  duration …») together, newest first, and `addMedia` puts an `.mp4` in the library's videos
  (Movies), not its images. The wait reads the table of what was added, and the pick taps the
  newest item of either kind: tapping the first photo sent an older photo instead of the video.

iOS:

- A Maestro `when: visible` condition (in `runFlow`) waits up to 7 s when the element never shows
  (2.13: `optionalLookupTimeoutMs` less the time since the last mutating command). The «Open in
  "<app>"?» answer after `openLink` paid it on every link; the provider now reads the screen for
  the alert itself (speed spec 3.6). Before adding one, see whether the provider can read the
  screen instead.
- `xcrun simctl openurl` with a link to the app's scheme asks «Open in …?» only when the app is not in front;
  with the app in front the link went straight in (0.29 s, iOS 27.2 simulator, 17-dic). `start: reset` relies on
  it and still answers the question when it shows (speed spec 3.7).
- Since iOS 26 a swipe right anywhere on a pushed screen is the system's "back", and
  react-native-screens cancels the app's own touch when it starts. The sample's chat reads that
  swipe, so its screen sets `fullScreenGestureEnabled: false`.
- The keyboard can cover the button that comes next: a number pad has no key that closes it, and in
  a field of several lines Return adds a line. A tap off the field closes it on both phones, with no
  change in the app (`keyboardShouldPersistTaps="handled"`), so a flow taps the page's title first.
  A drag does not do it on Android when the page fits the screen: nothing scrolls.
- `pod install` (inside `expo prebuild`) fails on "Unicode Normalization not appropriate for
  ASCII-8BIT" when the shell has no UTF-8 `LANG`. `build:ios` sets it.
- The photo picker's grid is found by `id: PXGGridLayout-Info`, which does not depend on the
  device's language. The simulator dates an added photo by its file, so each upload adds a fresh
  copy.
- The Files picker (`upload` with `picker: files`) shows what is in the simulator's On My iPhone,
  the Files app's `group.com.apple.FileProvider.LocalStorage` folder, which
  `xcrun simctl get_app_container <udid> com.apple.DocumentsApp groups` lists (asked for the group
  itself, simctl fails). A file's cell id is `<name without extension>, <extension>`. "Browse"
  and "On My iPhone" follow the simulator's language: English only. A file keeps its own name
  unless that folder already has one by it, in any letter case, or another file of the run took it:
  then it is numbered. The same file again in the run is picked again by its name. `stop` removes
  the copies, never a file that was there; after a `kill -9`, look in that folder.
- `clearState` leaves an app's keychain items, so an app that keeps its session there can start a
  flow signed in. `resetKeychain: true` on the target wipes the simulator's whole keychain before
  each flow (`xcrun simctl keychain <udid> reset`): every app's items, so use a simulator kept for
  test runs.
- A window that shows the simulator (Simulator, Xcode's device window) connects the Mac's
  keyboard to it; iOS then shrinks its own keyboard to the bar above it and keeps it so after the
  window closes and the simulator restarts. A field then keeps its focus after a tap elsewhere.
  The prep turns `AutomaticMinimizationEnabled` off (`simctl spawn <udid> defaults`) and `stop`
  puts it back. Quitting Xcode's device window also shuts down the simulator.
- A notification's banner (`xcrun simctl push`) shows for about 5 s and is not in the tree Maestro
  reads; tapped in Notification Center, the notification did not open the app (iOS 27.2
  simulator). `tapNotification` taps the banner's place (`50%,10%`) in the session's
  `maestro mcp`, as soon as the device's screenshot shows the banner: the first push after a
  simulator boots showed it 5.5 s late, so a fixed wait missed it. A Maestro CLI run starts too
  slowly to reach it. So on iOS `notify` and `tapNotification` go one right after the other in one
  `do:`.
- `expo-notifications` reads a pushed notification's data from the payload's `body` key: with the
  data at the top level the tap opened the app and did not navigate. Trazo pushes the payload as
  it is.
- Android 16 (API 36) Contacts is Jetpack Compose: no resource ids, and its window is secure (a
  screenshot comes out black). Wait for it by its title text.

Web:

- Expo Router keeps earlier stack screens mounted and hidden on the web build, so every locator
  matches visible elements only.
- The ARIA snapshot does not carry `data-testid`; the tree is a walk over the DOM.
- A tree read on a page takes milliseconds, so two reads back to back agree also while a list is still loading.
  The still-screen wait keeps two reads at least 150 ms apart in every profile; `settle: quick` only skips what
  the read itself took (speed spec 3.4). Before, the screenshot showed the list and the saved tree did not, and
  masks come from that tree. A chart that animates its growth is not in the tree, so the wait cannot see it.
- Playwright's `setInputFiles` hands a local Chromium the file's path, so the file never enters Node; to a browser
  on another machine it sends the bytes, up to 50 MB. `drop` fills a file input that is never put in the
  document: Chromium takes it, and the page sees no `change` or `input` event of it.
- A focused password field turns on secure input, also from headless Chromium. The web provider
  sets a password field's value with the native setter and `input`/`change` events, refuses to
  tap one, and after every action takes the focus from one the page focused, failing the step.

Runs and servers (spec 6.4):

- A server already up is used as it is. Give `ready` a `status` and `contains`, or another
  program answering on the port passes for yours.
- `history.json` is the history check's list; `trazo run` records to the store only.
- A round run while the same machine compiles a native build (Gradle, Xcode) failed on timeouts
  that had nothing to do with the app: a single-process test server took more than 120 s to
  answer its reset call. Run rounds when no build is compiling.
- A run is labeled with the commit each listed repo has checked out (`git rev-parse HEAD`), not
  with the commit its app build came from. Two branches built into one output folder: the second
  build replaced the first, and a round tested one commit under the other's label. Keep one build
  folder per branch, or write the build's commit next to it and compare before a round.

Disk:

- The store keeps each screenshot once (`objects/`), as lossless WebP named by the SHA-256 of the PNG
  it was taken as. Read one through `imagePath` or `read`, never by building a `.webp` path: a store
  from before WebP has PNGs under the same names. `packages/store/scripts/png-to-webp.ts` converts them.
- Each upload's fresh copy goes in
  `<store>/runs/<run>/media/` and is deleted when the phone session ends (a replay file points at
  the original). A run killed with `kill -9` leaves its copies: delete them by hand.

## Agent skills

Local agent working notes go in `.superpowers/`, which is git-ignored.
