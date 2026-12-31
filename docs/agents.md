# Trazo for agents

[Setup](getting-started.md) · [Selectors](#1-find-the-selectors-that-exist) · [Write and validate](#2-write-and-validate-a-flow) · [Run](#3-run-it) · [Diff](#4-see-what-changed) · [Investigate](#5-ask-why) · [Label](#6-label-it) · [Report](#7-a-picture-for-a-report)

How a coding agent writes a flow, runs it, reads what changed and labels it. The worked example is
the sample in `examples/requests/`. Every command takes `--config <path to flows.config.yaml>`
(found upward from the current folder when left out). Every command but `serve` takes `--json`,
which prints data with stable keys and absolute paths. Without `--json` each command prints one plain line per item.

Exit codes: `0` ok; `1` the thing asked about failed, or has a `bug` label; `2` the input is wrong
(an unknown run, screen or option, or a flow that does not validate).

**Agents never accept a change.** There is no accept command. An agent labels a change `intended`
or `bug`, with a reason; only a person accepts, from the local viewer. An agent never starts
`trazo serve` to accept, never posts to its `/api/` routes, and never presses Accept in a browser.

In a project that has Trazo installed, the command is `bunx trazo` (or `npx trazo`), and it finds
the config on its own. The commands below are written for this repository's sample, from its root:

```bash
alias trazo='node packages/cli/src/main.ts'
C='--config examples/requests/flows.config.yaml'
```

## 1. Find the selectors that exist

```bash
trazo screens --target mobile --profile web-390 $C
```

Every known screen, with its elements (role, text, id) from the screen's accepted capture, or else
its latest one. Write selectors from this list, not from memory:

```
mobile/new-review web-390 (latest, run 20261208-041856-d1kn)
  group "Check and send"
  group id: review-category "Paperwork"
  group id: review-details "I need a copy of a lost contract"
  group id: review-photos "0 photos"
  button id: review-send
  group "Send"
```

Prefer `{ id: … }` (the app's `testID`, the sites' `data-testid`). On the web build a button with
an id often has no text of its own; its text is in the group under it. A text of the list is found also
when no element holds it whole: an element with text beside a child (a tab with its count in a badge) by its
own piece as well as by its whole text, and an empty field by the placeholder it shows (once something is
typed, by its id). A control that shows no text (a button that is an icon) is found by its `aria-label`, its
`aria-labelledby` or its `title`, though the list does not show it: write it in an action or in `expect:`, not in
`landmarks:`. An element that reads the text whole goes first, so what acts on one of those three waits a second
for it; a `testID` waits for nothing.

`{ contains: 'the message' }` finds a text by a piece of it, taken literally and in any letter case. Use it when an
element says more than the flow can know: on a phone a chat bubble is often one element that reads who wrote it, the
time, the message and whether it was read. It goes wherever a selector does, alone (not beside `id` or `text`), and
names the smallest element with the piece in its text. A short piece is in many texts and the first one wins, so
prefer an id or the whole text. On the web it reads the text an element shows, not its `aria-label` nor what is
written in a field; `landmarks:` and `mask:` look in the element tree, where a word in bold is a text of its own.

```yaml
- wait: { for: { contains: 'I sent the photos' } }
```

On the web a selector finds only what a person can reach: visible, across the window, not inside an
`[inert]` (a navigator marks so the tabs and screens it keeps mounted out of use), and, of several
elements with one id, the one on top at its middle. A tap looks its element up again every 2 s, so a
tab that changes right after the lookup does not hold it on the old tab's row; a text that takes no
pointer (a label in a pressable) is tapped through to what holds it. When a tap still fails, the
step's error says what covered the element or why it could not be reached.

## 2. Write and validate a flow

Flows are YAML files under the config's flows folder (`examples/requests/flows/<category>/`). A
step acts on one target (`on:`), may name the screen it ends on (`screen:`), and can check where it
landed (`landmarks:`) and what it shows (`expect:`). `mask:` lists elements or rectangles that the
diff ignores, such as a clock: a selector masks every element it matches (a time on each row of a
list), in the pixels and in the text changes.

```yaml
- on: mobile
  screen: chat
  do:
    - tap: { id: request-chat }
  mask: [{ id: chat-updated }] # the machine's time, different every run
  landmarks: ['Messages', { id: chat-input }]
```

A backend step has no screen, so the viewer shows it as a bolt on an arrow; its `note:` is what a person reads
there. Write one on every backend step: what it is for, not the request (the viewer shows the request too).

```yaml
- on: api
  note: 'Signs the back office in as an admin, to approve the request.'
  call: { method: POST, path: /test/session, body: { role: admin } }
  save: { token: { json: token } }
```

A step with no `landmarks:` uses the ones a person's accept kept for that screen (picked from the
accepted capture's element tree), so most steps need none; list them only to override. The run
log says when a step's landmarks come from an accepted capture. Only a person's accept in the
viewer writes them: an agent cannot.

When a screen is renamed on purpose, `replaces: [old-name]` on the step tells the diff so, instead
of leaving it to guess.

`from: <flow>@<screen>` runs that flow up to the first step that ends on the screen, counting the
steps it pulls in through its own `from:`. When that flow visits the screen twice (it opens a chat,
leaves and comes back), `from:` stops at the first visit and the rest of the flow never runs: give
the later visit its own screen name, or make the first step `use: <flow>` to run the whole flow.

A target's `statuses:` in the config lists the elements that mark a capture as `loading`,
`error`, `auth-wall` or `empty-state` (checked in the order error, loading, auth-wall,
empty-state, whatever the config's order; none matching is `ok`).
Every capture's status is stored, and `diff`, `history` and `why` name it when it is not `ok`. A
`loading`, `error` or `not-found` capture is never compared as a design change. A step fails for a status only
when it says so:

```yaml
expect:
  - status: ok # fails when the screen shows a spinner or an error the config lists
```

With `deepLinkGuard: true` on a target, a step that only opens a path with an id
(`open: /requests/${requestId}`, no `do:`) and shows `ok` also opens it once per run with an id
that cannot exist; when both look the same, the capture is
`not-found`: the page under test was likely a "does not exist" page. Read the run log line before
trusting such a capture.

`route: /requests/[id]` on an app step with `screen:` says which route of the app that screen is.
Phones record no URL, so without it the viewer cannot tell that a phone run reached the route
(the viewer draws routes no step reached in gray when the config lists them, `screens:`).

`upload: { into, file }` picks a photo on every platform (`file` is relative to the config, or a
file outside the repo, below): on web
it sets the file input; on iOS and Android it adds a fresh copy of the file to the photo library,
taps `into`, and picks the newest photo in the system picker (on Android after waiting until the
picker shows the new photo, which can take a moment). A video (`.mp4`, the one video Maestro's
`addMedia` takes) goes the same way: on Android into the library's videos (Movies), and the picker
labels it "Video taken on …". It works in any device language:
the iOS picker is found by an id, and for the run Trazo sets the Android picker alone to English
(Android 13 and later), then puts its language back. On Android 12 or older the device language
must be English.

When the app opens the system Files picker instead (a document picker), add `picker: files`:
`upload: { into, file, picker: files }`. On iOS Trazo copies the file into the simulator's On My
iPhone, opens "Browse" and picks the file by its name, and removes the copy when the run ends; the
simulator must be in English. On Android a photo (`.png`, `.jpg`, `.jpeg`, `.gif`) goes to the
photo library and any other file (a PDF, a Word file, a video) to the device's Download folder;
the picker's "Recent" lists both, and Trazo picks the file there by its name. When the run ends,
Trazo removes every file `upload` put on the device, photos too, each with its entry in the
device's media library, and never one that was there before. The web ignores `picker`.

The file keeps its own name on the device, so an app that shows the picked file's name shows the
same name as on the web, run after run. Trazo numbers it instead (`<ms>-<n>.<ext>`, a new name
every run, so mask it or rename the file) when the device already has a file by that name where
Trazo puts it, in any letter case (On My iPhone; on Android the folder, or anywhere in the media
library, which "Recent" lists), when an earlier upload of the run took the name for another file,
or when the name has a character other than ASCII letters, digits, `_`, `.`, `-`, spaces and
parentheses. The run log says which. The same file uploaded again in the run (two flows that send
the same document) keeps its name and is picked again, except a photo on Android, which is
numbered: `addMedia` would add a second photo by the name. A photo picked with the photo picker keeps a numbered name: Trazo picks the newest
photo there, not a name.

A file too large to commit (a 50 MP photo, a 300 MB PDF) is made outside the repo, in a cache
folder, and `file` names it there: an absolute path, a path from the home folder (`~/…`), or a value
(`'${cache}/photo-50mp.jpg'`, with `cache` from the environment's `values:`, or `{ fromEnv: NAME }`
to read it from a variable, which then shows as `<secret NAME>` in the logs). The same value works
in the `run:` that makes the file: `~/` at its start is the home folder there too, though the rest is
quoted. `validate` only warns when such a file is not there yet, since a step before the upload may
make it; a missing file in the repo is still an error. Make it in a backend step before the upload, a command that exits at once
when the file is already there:

```yaml
- on: tools # a backend target
  note: 'Makes the large photo outside the repo, once per machine.'
  run: node scripts/make-large-photo.ts ~/Library/Caches/example/photo-50mp.jpg
- on: mobile
  screen: new-photos
  do:
    - upload: { into: { id: photos-add }, file: ~/Library/Caches/example/photo-50mp.jpg }
```

When the file is not there as the step runs, the step fails: `The file \`…\` to upload is not there
(<path>). A file kept outside the repo is made before the run: …`. On a phone each upload copies the
file into the run folder (`media/`), until the run ends.

`longPress: <selector>` holds an element: Maestro holds 3 s, the web 1 s, over the usual 500 ms
long-press handler. For a handler that measures how long it was held (a recorder that starts on a
long press and stops on release), `longPress: { on: <selector>, hold: <ms> }` holds it that long
(1 to 60000): the web keeps the mouse button down `hold` ms. It works on the web only: a phone refuses it with a message (2026-12-12: no way of holding on the iOS simulator or the
Android emulator reached a React Native app as a press held and then released; Maestro's swipe in place, `adb input
swipe`, `adb input motionevent`). Run it with `only: [web]`. Count the handler's
delay and the app's own start in `hold`: a recorder that starts 350 ms into the press and needs
2 s of sound wants more than 2350. `swipe` takes a direction (the whole screen) or
`{ on: <selector>, direction }`, which starts on the element's center and ends at 90 % (right,
down) or 10 % (left, up) of the screen, as Maestro does on a phone. So an element near the right
edge moves little to the right: swipe a left-aligned or full-width element right.

```yaml
- on: mobile
  screen: chat-message-read
  do:
    - swipe: { on: { id: chat-message-4 }, direction: right }
  expect:
    - visible: { id: chat-read-4 }
```

On the web both are mouse moves (a held click; a press, a move in steps, a release): whether the
app reacts to them is up to its gesture code. On iOS 26 and later a swipe right anywhere on a pushed
screen is the system's "back", and it takes the touch from the app's own gesture: in a React Native
app, the screen that reads a swipe right sets `fullScreenGestureEnabled: false` (back stays at the
left edge).

`capture: false` on a step keeps nothing of the screen after it: no element tree, no screenshot,
no status, not even when the step fails. It is for a system screen that shows a person's data,
such as a contacts or location picker. The step opens the picker and closes it again, so the
next capture is the app:

```yaml
- on: mobile
  only: [ios]
  capture: false # the system photo picker shows the device's photos: never captured
  do:
    - tap: { id: photos-add }
    - wait: { for: { id: PXGGridLayout-Info }, timeout: 15000 }
    - tap: Cancel
  expect:
    - visible: { id: photos-add }
```

Such a step names no `screen:` and takes no `landmarks:`, `mask:`, `route:`, `save:`,
`expect: status` or `expect: text` (`validate` refuses them); `expect: visible` and `notVisible`
are checked in memory and kept nowhere. Its errors name the selector, never what the screen
showed. The run log says `<flow> step N: not captured (capture: false)`, and the viewer shows
"Not captured (capture: false)" where its image would be. The next step that names a screen
still compares with the screen before the picker: when it ends on the same screen as before, give
it that screen's name, or a step with no `do:` fails as "did not change". The other way round, a check is lost:
when the `capture: false` step itself moves the app to another screen, the next step's own action is not checked
to change anything, since the screen after the picker is never read. The replay file keeps
the step's commands, with a comment above them: run by hand, `maestro test` saves a screenshot
and the screen's tree under `~/.maestro/tests` when a command fails, so delete that run's folder
after a failed hand run.

`permissions:` on a flow gives the app, at that flow's start, what a person can refuse:
`allow`, `deny` or `unset` (the app never asked, so the system asks when it does) for `camera`,
`contacts`, `location`, `microphone`, `photos`, `calendar` and `notifications`. Off when left out:
on a phone the app gets every permission, in a browser none.

```yaml
name: photo-denied
from: new-request@new-photos
permissions: { photos: deny }
```

They hold for that flow's own start only: the next flow starts with every permission again. Only
the flow given to `trazo run` sets them; a flow it pulls in through `from:` or `use:` runs with
its permissions, and `validate` warns on a flow with `permissions:` that another one pulls in. The
run log names them once per flow. On iOS `location: deny` is sent as `never` (Maestro cannot take
`deny` there), and the simulator ignores `notifications` (`validate` warns). On Android a `deny` or
`unset` is a revoke, so the app's request shows the system's question, which a step answers. On
Android API 36 its "Don't allow" is `com.android.permissioncontroller:id/permission_deny_button`
the first time, and `com.android.permissioncontroller:id/permission_deny_and_dont_ask_again_button`
when the app asks again after one refusal. On an emulator with Google's "Location Accuracy" off, an
app that asks for a precise location first gets a Google Play services dialog in front of its own
screen; `android:id/button2` is its "No thanks". The
web grants only `allow` for `camera`, `microphone`, `location` and `notifications`; `contacts`,
`photos` and `calendar` have no web meaning and are skipped with a log line.

### Large text

`fontScale:` on a flow sets the phone's system text size while it runs, as a multiple of the default
size (1), from 0.8 to 3.2. It is set before the app starts, and the next flow starts at the device's
own size again; `stop` puts the device's size back, also after a cut run (the next session, from
`<store>/devices/`), as the rest of the device prep. The run log says what each phone got.

```yaml
name: register-large-text
title: A person registers with the largest text the phone offers
fontScale: 2
steps:
  - use: register
```

- **iOS** has sizes, not a number: Trazo sets the content size category whose Body text is nearest
  (`xcrun simctl ui <udid> content_size <category>`), the larger on a tie. Body is 17 pt at the
  default `large`; 1.3 is `extra-extra-extra-large` (23 pt), 1.5 `accessibility-medium` (28 pt), 2
  `accessibility-large` (33 pt), 3.2 `accessibility-extra-extra-extra-large` (53 pt). How much an
  app's text grows at each one is the app's: React Native, for one, has its own factor per category.
- **Android** gets the number as it is (`adb shell settings put system font_scale <n>`). Android's
  own settings go up to 2 (Android 14 and later; 1.3 before); a larger value is set as given.
- **Web:** a browser has no system text size. `trazo run` refuses such a flow on the web (exit 2);
  large text on the web is tested with a narrow window, `--viewport 320x800`, on the flows as they are.

The captures of such a flow go under a profile of their own, the device's with `-text<percent>`
(`ios-iphone-17-pro-text200`): the same screen in large text is compared with itself in large text,
never with its default size, so a large-text flow can `use:` the plain one and keep its screen
names. As `permissions:`, only the flow given to `trazo run` sets it: one pulled in through `from:`
or `use:` runs at the size of the flow that pulls it in (`validate` warns). The replay file says,
above such a flow, the command that set the size. By hand, the device's own size back: on iOS
`xcrun simctl ui <udid> content_size large`, on Android `adb shell settings delete system font_scale`.

### Notifications

`notify: { payload, app }` delivers a notification to the app on a phone, and `tapNotification:
<text>` taps it. `app` is the state the app is in when it arrives: `background` (warm: the home
key) or `closed` (cold: its process ended). Both are phone actions: a step that can run on the web
fails `validate`, so give it `only: [ios, android]`. The step that taps names the screen the
notification opens, with its `route:` and `landmarks:`, as any step; before it, leave the app on
another screen, so arriving proves the tap navigated. The app must already have the notification
permission (the iOS simulator ignores `permissions: notifications`: let a step accept the app's own
question). The permission does not carry over to the next flow.

```yaml
- on: mobile
  only: [ios, android]
  screen: case-from-notification
  route: /cases/[id]
  do:
    - notify: { payload: '${notice}', app: closed }
    - tapNotification: '${noticeTitle}'
  landmarks: [{ id: case-stage }]
```

- **iOS.** `payload` is the APNs body, a JSON object, pushed as it is with `xcrun simctl push`
  (written to `<run>/notifications/<n>.apns`): put the app's data where its notification library
  reads it (`expo-notifications` reads the payload's `body` key). The banner is not in the tree
  Maestro reads, and tapping the notification in Notification Center does not open the app on the
  simulator, so `tapNotification` taps the banner's place (`50%,10%` of the screen). The banner is
  in the device's screenshot, though: `notify` keeps the top of the screen as it stands before the
  push, and `tapNotification` reads the screen until that part changes (up to 12 s), then taps. A
  banner that never shows fails the step saying so, with no tap. The first push after a simulator
  boots showed its banner 5.5 s late; later ones within 0.5 s. When the screen cannot be read,
  the tap goes blind, 700 ms after the push. On iOS `tapNotification` must come right after
  `notify` in the same `do:` (`validate` says so): the banner lasts about 5 s. The text cannot be
  checked before the tap; when the step fails after it, its error says what Trazo saw.
- **Android.** The app target needs a `notificationLink`: a path of a test build of the app that
  posts the notification itself, with `{payload}` where the payload goes (UTF-8, base64url), opened
  through the target's `scheme`:

  ```yaml
  targets:
    mobile:
      kind: app
      scheme: example
      notificationLink: /test/notify?payload={payload}
  ```

  Trazo opens it and presses home at once, then waits until `dumpsys notification` shows a new
  notification record of the app (a new notification, or one that replaced another with the same
  id: the count can stay). The link should post a few seconds later, so the notification arrives
  with the app in the background as a real push does; one posted at once arrives through the app's
  foreground handling, which may hide or dismiss a notification for the screen it is on. If nothing
  comes in 8 s Trazo opens the link once more (an app still settling after a link a few seconds
  before, such as a sign-in link, can drop it) and waits up to 10 s (the step fails saying so
  otherwise). With `closed` it then ends the process with `am kill` and waits until it is gone
  (never `am force-stop`, which removes the app's notifications).
  `tapNotification` opens the notification shade and taps the notification whose
  text contains the given one, waiting up to 10 s for it.

- **What Android does not test.** The notification is posted by the app, not received: the push
  service's trip, how the app's push library turns a remote message into the notification's data,
  the app's own drawing of a remote message and its background work stay out. What it tests is
  the app's handling of a tapped notification, warm and cold.

The replay file says, in a comment, where the run delivered or tapped a notification: Maestro alone
cannot deliver one.

### Drop a file, restart the app, a link with the app closed

`drop: { on, file }` drags a file from the computer's disk onto an element and lets go, as a person
drags one from the desktop. The element under the middle of `on` gets `dragenter` and `dragover`,
then `drop`, with the file in `dataTransfer.files` (type `Files`). `file` is as `upload` takes it:
relative to the config, absolute, `~/…` or a value. Web only: a phone has no disk to drag from, so
`validate` refuses a step that can run on one; give it `only: [web]`. The step fails when the page
takes no drop there (its `dragover` did not call `preventDefault`, so a browser would not drop; the
page gets `dragleave` instead) and when another element covers the middle of `on`.

```yaml
- on: mobile
  only: [web]
  screen: chat-with-file
  do:
    - drop: { on: { id: chat-messages }, file: fixtures/contract.pdf }
  landmarks: ['contract.pdf']
```

The file reaches the page through a file input of Trazo's that is never put in the document:
Chromium gets the file's path and reads it from the disk, so a 150 MB file is never loaded into
Trazo's process, and the page sees no `change` or `input` event of that input. (Playwright sends the
bytes instead, up to 50 MB, only to a browser on another machine; Trazo's runs on this one.)

`restart: true` ends the app's process and starts it again with its data kept: a cold start, as when
a person swipes the app away and opens it again. The step's `screen:` and `landmarks:`, or the next
step, check where it starts (signed in, or back at the sign-in). It clears nothing and changes no
permission: the flow's start did that.

- **iOS:** `xcrun simctl terminate`, then `xcrun simctl launch`.
- **Android:** the home key, then `am kill` until the process is gone (sent again every 250 ms; after
  5 s `am force-stop`, which also removes the app's notifications, said in the run log), then the
  launcher activity (`am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n <app>/<activity>`), waiting up to 5 s for its
  process.
- **Web:** the page closes and a new one opens at the app's address, in the same browser context:
  cookies, localStorage and IndexedDB stay; sessionStorage and the page's memory go, as a process's
  memory does.

Maestro's `launchApp` is not used: it sets every permission (all `allow` when given none), and the
app would lose the flow's `permissions:` and what it was answered since.

`link: { path, app: closed }` opens a link of the app with the app closed: the process ends as for
`restart`, then the link starts it, through the target's `scheme` as `open:` (`validate` says when a
phone step's target has none). On iOS «Open in "<app>"?» is answered when it shows, as for `open:`.
On the web a new page opens at the path, in the same context. `closed` is the only value: a link
with the app running is the step's `open:`.

```yaml
- on: mobile
  screen: request-from-link
  route: /requests/[id]
  do:
    - link: { path: '/requests/${requestId}', app: closed }
  landmarks: [{ id: request-status }]
```

The phone's replay file runs Maestro's nearest commands (`stopApp`, then `launchApp` or `openLink`)
under a comment that says what the run did instead; the web's replay does what the run did. The
sample's `stay-signed-in` runs both on an iOS 27.2 simulator, an Android 16 emulator and the web
(2026-12-13). On Android it found links lost by the app itself: see AGENTS.md, Gotchas.

```bash
trazo validate $C                      # every flow: schema, references, provider support
trazo validate examples/requests/flows/requests/new-request.flow.yaml $C
```

Each problem is one line with file, line and column. Fix every `error` before running.

## 3. Run it

```bash
trazo run new-request --platform web $C
trazo run case-happy-path --platform ios --device <simulator udid> $C
trazo run new-request --platform web --from 3 --to 5 $C   # a slice of one flow
```

iOS and Android need `--device`; Trazo never picks one. The runner starts the servers the config
lists (a server whose `ready` URL already answers is used as it is, and the `server … already up`
line names the pid and folder of the process that answered: check it is the one you meant), keeps
one app session for the whole run, and stores a screenshot and an element tree after
every step, each step as soon as it ends.

A server's `ready` is a URL (any answer below 500 means it is up) or
`{ url, status, contains }`: then the answer's status must equal `status` and its body (the
first 64 KB) must contain `contains` as plain text. The runner waits for that answer from a server
it starts. When something already answers at `url` with another answer, the run stops before any
flow, naming the pid and folder of what answered, what it answered and what the config expects:
stop that process or change the port.

A run stopped with Ctrl-C or SIGTERM marks itself and its current flow `interrupted`, keeps the
steps it did, stops its sessions and servers, and exits 130 (Ctrl-C) or 143 (SIGTERM). A run killed
with no chance to clean up (kill -9, a crash) also reads `interrupted` in `trazo runs`, `trazo diff`
and the viewer once its process is gone; only a run whose process still lives reads `running`. An
interrupted run is not a result: do not read its missing flows as passed, and run it again. A run
that stops on an error that is no step's own (a store write, a full disk) is `failed`: the error is
on the step it cut off (`The run stopped here: …`) and in the last line. A step whose screen could
not be read or saved fails too, so a ✓ always has its capture. The line before the last names the run id. `--viewport 1280x800` runs the app's web build at
another size (its profile becomes `web-1280`); `--flows <dir>` runs another flows folder.

### Speed

`speed:` in the config names profiles; `--speed <name>` picks one, and without it the run uses the config's
`default` (`full` when the key is missing). `full` is a person's pace: every sign-in in full, animations on,
Maestro's normal settle after each tap. A profile changes only `shortcuts` (`once`, `always`, `never`),
`animations` (`off` quiets the device) and `settle` (`quick` shortens the wait after a tap). The run log's
second line names the profile; `--json` has `speed`.

A flow with `shortcut: sign-in` stands in for `use: sign-in`: under `once` the first `use: sign-in` of the run
runs in full and the later ones take the shortcut; under `always` all do. The shortcut must end on the same
screen and save the same values on each platform it has steps for (`validate` checks both). A flow with
`needs: [..]` reads values its caller saves; run one of its callers, not the flow itself.

A profile never changes a screen: a capture that differs between a `full` and a `fast` round is a finding or a
bug. Design and as-built detail: `docs/design/speed.md`.

### Environments

A config may name environments (`environments:` in `flows.config.yaml`): each one changes target
URLs, picks the servers to start, gives values to every flow and has its own store. A run uses the
default one unless `--env <name>` names another:

```bash
trazo run login --platform web --env other-api $C
trazo runs --env other-api $C   # every reading command takes --env: each environment has its own store
```

A flow runs on the default environment, and on another only when its file lists it
(`environments: [other-api]`); otherwise the run stops before anything starts, exit 2. An
environment with `allFlows: true` (a branch's own one, never a protected one) takes every flow without
it listing it. **Agents
never pass a protected environment** (one marked `protected: true`, production-like): only a
person runs those. A value an environment reads from a variable (`{ fromEnv: NAME }`) is a
secret: the run log, the replay files and the errors show `<secret NAME>`, never the value.
A web target's `openTimeout` (ms, default 15000) is how long a page may take to open; an
environment of a deployed site reached over a slow link can raise it in its `targets:`.

### Network

`network: { allow: [127.0.0.1, localhost] }` at the top of the config keeps a web run off every
other host (an environment may name its own `network:`, which replaces the top one for its runs, so a
run against a deployed site reaches that site's hosts and a local run still reaches only the machine): each request to a host not on the list is aborted, popups and WebSockets included
(`data:`, `blob:` and `about:` pass; a port in the list is ignored). Each one is a line
`blocked: GET https://host/path` in `run.log` and in a failed step's last log lines, with no query
string or body; the run's last lines say how many were blocked and to which hosts (`blocked` in
`--json`). A blocked request does not fail the step by itself. Web only: Maestro cannot block, so an
iOS or Android run of the app is not covered.

## 4. See what changed

```bash
trazo runs --platform web --limit 5 $C   # result: ok, failed, interrupted, or running
trazo diff <older run> <newer run> $C
trazo diff <older run> <newer run> --flow new-request --screen mobile/new-review $C
```

Both runs must be of one platform: two platforms exit 2. When the first run started after the
second, `diff` says so on stderr and still reads the second as the newer.

`diff` lines up each flow's screens in both runs, per profile, as a text diff does. Each item is
one of:

| `kind`                             | Meaning                                                                                                                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `same`                             | no pixel region and no element change                                                                                                                                    |
| `changed`                          | `sentences` say what changed; `changed` and `moved` list the pixel regions; `highlight` is an image with the changes drawn on the newer screenshot                       |
| `added`, `removed`                 | a screen only one run has                                                                                                                                                |
| `renamed`                          | one screen went away and one with mostly the same text came (`similarity`)                                                                                               |
| `possible-merge`, `possible-split` | several screens became one, or one became several: a guess, not a fact                                                                                                   |
| `not-reached`                      | a run whose flow failed or was cut off never got to this screen (`by`: `a` or `b`); it says nothing about the screen. Comparing stops there                              |
| `status`                           | one side's capture shows `loading`, `error` or `not-found` (`status.a`, `status.b`): not the design, so it is not compared. Run it again (`not-found`: read the run log) |

A plain-text example, from the sample's web runs:

```
flow profile-logout (web-390): A ok; B ok
  same mobile/welcome
  same mobile/login
  same mobile/home
  changed mobile/profile: Moved group left 129 (profile-large-text); Added group "Off" (profile-large-text-state) (highlight: …/objects/63/569f….webp)
  same mobile/welcome
```

A flow that failed shows the step, its screen and its error: `B failed at step <n> <target/screen>: <error>`.
Open the `a`, `b` and `highlight` image paths to look before you judge.

## 5. Ask why

```bash
trazo history mobile/profile --profile web-390 $C
trazo why mobile/profile --profile web-390 $C
```

`history` lists every capture of the screen, each compared with the same visit of the same flow in
the run before. `why` names the baseline (the accepted capture, or else the screen's first
capture), the last run whose capture had no pixel region against it, the latest run, and for each
repo in the config the commits in between:

```
mobile/profile web-390
  baseline: first capture, run 20261208-034248-wema (profile-logout#1)
  last run with no region against it: 20261208-034435-p57j (profile-logout#1)
  latest: 20261208-041856-d1kn ok, differs: Moved group left 129 (profile-large-text); Added group "Off" (profile-large-text-state)
  sample a355746..2ce792a
    2ce792a fix(example): large-text checks the switch is on; web server only for web runs
    …
```

Read those commits before deciding whether a change was meant.

## 6. Label it

```bash
trazo label mobile/new-review intended \
  --reason 'The send button now says "Send request" and is green, as the design asked.' \
  --runs <older run> <newer run> $C
trazo label mobile/my-requests bug \
  --reason 'On Android the list never refreshes, so "Needs info" does not appear.' \
  --runs <older run> <newer run> --profile android-sdk-gphone64-arm64 $C
```

A label is a verdict about the change between two runs, on one screen and profile (`--profile`
when the screen was captured on more than one). It is written `by agent` unless `--by person` is
given. Labels are kept; nothing is accepted. Nothing tells an agent from a person: an agent never passes `--by person`. A `bug` label on the latest run makes `history`, `why`
and that run pair's `diff` exit 1 until a newer run exists. Exit 0 after a newer run does not mean the screen
is fixed: look at its `diff`.

## 7. A picture for a report

```bash
trazo shot 'screen?screen=mobile/profile' --out profile.png $C
```

`shot` writes a PNG of one viewer view (`map?whole`, `map?flow=<flow>`, `screen?screen=<target/screen>`,
`review`, …) through headless Chromium, on this machine only. It starts and stops a read-only viewer
for the picture (every write refused); that is not a reason to open the viewer's accept routes.

## The sample's history

`examples/requests/history/` makes a history to practise on: the sample at 8 versions, each with a
deliberate change (the versions table in `docs/design/sample.md`).
The app reads its version from the API at start, so one build serves all 8. It never guesses
one: `run.ts` checks after each run that the app read the version it asked for, and records a run
whose app did not as failed.

```bash
node examples/requests/history/run.ts --platform web                        # versions 1 to 8
node examples/requests/history/run.ts --platform web --versions 7-8 --viewport 1280x800
node examples/requests/history/check.ts                                     # each row, reported or not
```
