# Trazo: design

What Trazo is, why it works as it does, and what was measured on the way. "As built" notes say when a part was made and how it differs from the first idea.

## 1. Intent

Teams with a mobile app plus web back offices already write end-to-end flows twice: Maestro for the native app and Playwright for the app's web build (Expo web) and the back offices. Each runs alone, so neither can check a journey that crosses systems. Example: the user does something on the phone, an agent reacts in the back office, and the phone has to show the new status in the chat and in its lists.

The library gives one flow format (the IR) that:

1. compiles to Maestro (the native app on iOS and Android) and Playwright (the same app's web build, and web-only sites such as back offices), and runs them in one scenario, in order, without restarting the app between steps;
2. turns every run into a map of the product: real screenshots laid out left to right or top to bottom, connected by the flows that pass through them, with zoom and pan;
3. keeps every run, so any screen or flow can be seen as it was at any earlier run, with visual and text diffs between runs;
4. is built so an AI agent can write a flow, run it, read the diffs and judge whether a change is intended or a regression, without a person in between.

Closest prior art: **Revyl Atlas** (revyl.com/atlas), a hosted, paid product that builds a map of an app's screens and taps from tests, sessions and AI exploration, with per-flow paths and screens over builds. Trazo differs in being local and open source, written flows instead of AI exploration, one scenario across app, web sites and backend, and diffs as data for agents. Atlas is an idea source only.

It is a standalone library with its own sample project. Real products use it the way an app uses React Native: the library repo never references them.

## 2. Goals, non-goals, anti-goals

**Goals**
- Write a flow once. An app flow runs on iOS (simulator), Android (emulator) and the app's web build (Expo web). Web-only sites run on the web.
- A single scenario can mix app, site and backend steps, and values pass between them (an id created in the app is used by the back-office step).
- A zoomable, pannable map of screens (left to right or top to bottom) with screenshots, built from the flows and their runs.
- A time machine: pick any run and see each screen and flow as it was then.
- Diffs between runs: per screen (pixels and on-screen text) and per flow (screens added, removed, renamed, merged).
- Agent-friendly: a published format, validation with line numbers, JSON output on every command, text next to every screenshot, and a guide for agents.
- A sample project in the repo that shows a cross-system scenario end to end.
- One hosted viewer per product (for example `e2e.<product domain>`).

**Non-goals (v1)**
- Running in CI or on cloud machines. Runs happen on one developer Mac.
- Automatic exploration or crawling of the app. Flows are written.
- AI-driven steps (steps that find elements by looking at the screen).
- Picking flows automatically from what changed in git (a later feature; see 6.11).
- Replacing unit or component tests.

**Anti-goals (it fails even if it works)**
- Writing a flow takes longer than writing the Maestro file and Playwright script by hand does today.
- The diffs are so noisy (clocks, dates, avatars) that people stop reading them.
- The app visibly restarts in the middle of a scenario.
- An app flow needs a separate copy per platform (the twin files this replaces).
- The library repo contains names, screens or data of any real product.
- Accepting a change as the new normal happens without a person.

## 3. Constraints

- Runs happen on one developer machine, started by a person when they choose, and only for the flows they pick.
- Only one simulator or emulator at a time.
- Scenarios that change data run against a development backend, never production.
- The core is ours: the flow format, compiling, the runner, how runs and screens are stored, the flow diff and the agent interface. No existing E2E or visual-testing product (flowshot, Argos, WebdriverIO, Midscene and similar) is adopted as the base; they are ideas only. Generic building blocks are libraries. The set:
  - map canvas with zoom and pan: React Flow (`@xyflow/react`), so the viewer uses React;
  - UI components: HeroUI v3 (`@heroui/react` + `@heroui/styles`; React 19, Tailwind CSS v4, built on React Aria; Apache-2.0);
  - layout, left to right or top to bottom: ELK layered (`elkjs`, option `elk.direction` RIGHT or DOWN), in a Web Worker for large maps;
  - image loading and resizing: `sharp`; pixel diff: `pixelmatch` 8 (its `ignoreMask` does the masking);
  - talking to `maestro mcp`: the MCP client SDK (`@modelcontextprotocol/sdk`);
  - YAML with line numbers: `yaml`; schema checking: `ajv`;
  - storage: `node:sqlite` (built into Node; the machine runs Node 26.14, where it loads without a flag). If it turns out unstable on the chosen Node line, `better-sqlite3`.
  - `elkjs` is EPL-2.0 licensed (copyleft per file). Using it unmodified from npm is fine for an MIT library; modifying its files is not.
  Development tooling (TypeScript, a test runner, a bundler) and the sample app's own stack (Expo, React Native) are allowed.
- Hosting the published viewer is up to each product: `publish` writes plain files.
- Maestro 2.13.0 or later (below 3), with Java 17.

## 4. Decisions

- One flow format (IR) compiled to Maestro and Playwright.
- Each screen has a name.
- The time machine steps through runs. Each run is labeled with the commit of every repo it ran against (this replaced "one step per merge to main" once it was clear runs happen on a laptop).
- Runs are started by hand, on a developer machine, only for chosen flows.
- Other E2E tools are ideas only; the IR and the app + web flow engine are built by us. Generic pieces (PNG, diff, map canvas, layout) can be libraries.
- Agents must be able to write, run and check flows on their own.
- Only a person accepts a change as the new normal. Agents label changes (intended or bug, with a reason).
- The flow file itself is the IR, in YAML, checked against a published schema.
- How the phone side runs: D (one Maestro session through `maestro mcp`). It passed on iOS and Android (5.1).
- One app flow runs on iOS, Android and the app's web build (Expo web); sites run on the web only.
- Maestro and Playwright are providers behind one interface; other providers (WebDriver, ADB, simctl, Chrome DevTools) can be added later. v1 ships only Maestro and Playwright.
- The sample must be rich enough to show everything the library does (states, branches, cross-system, every kind of change).
- The map can be laid out left to right or top to bottom, with a switch.
- Every flow has a plain title, written as a sentence ("Person registers and uploads their first photo"), shown in the viewer. The short name stays for commands and agents.
- A flow's folder is its category. The viewer groups flows by category; picking a category highlights all its flows.
- Picking a flow on the map highlights its screens and zooms to them.
- The viewer's UI components are HeroUI v3.
- The map opens on flows: the picked flow is one numbered strip of screens across systems; "Whole map" shows every screen in one layout. No band per system.
- Less on screen: titles instead of short names, systems and devices as icons, one line of context, one main action per panel, keyboard shortcuts only in the help.
- The sample's app and sites use plain components (React Native core components, plain HTML), no UI kit, so the example is easy to read.

## 5. Approaches

The open question is how a scenario that mixes phone and web actually runs. It only matters on iOS and Android runs. On a web run, the app and the sites are all Playwright, driven by one process.

**D. One Maestro session held open through its MCP server (chosen: 5.1).** Maestro 2.13.0 ships `maestro mcp`, a long-running process that keeps one device session and offers, among others: `run` (raw Maestro commands as YAML, or flow files, with `env`), `take_screenshot` and `inspect_screen` (the current screen's element tree as compact JSON). Checked on the development machine on 2026-12-07 by listing its tools; not yet run against a device. The runner starts it once per run and talks to it over stdio:
- each app step is sent as its own `run` call, followed by `take_screenshot` and `inspect_screen`. This gives a screenshot and element tree after every step, which plain `maestro test` cannot do from inside a flow (there is no YAML command for the hierarchy);
- `save:` reads the value from the `inspect_screen` JSON in the runner. No `runScript` HTTP is needed;
- Maestro starts once per run, and the device session never closes between app and site pieces;
- the same steps are also written out as a normal Maestro YAML file, so a failure can be replayed by hand with `maestro test`.
- Risk: the MCP tool names and payloads are newer than the CLI and may change between Maestro versions. The library pins a Maestro version range and checks the tool list at startup.

**A. Split into pieces, one `maestro test` per piece (alternative).** Consecutive app steps compile to one Maestro file. The runner runs the pieces in order, and only the first one launches the app.
- Each piece is a plain Maestro file.
- Maestro starts once per piece (cost not measured).
- Whether the app survives between two `maestro test` runs is not a documented guarantee. On iOS, Maestro 1.40.0 sent the app to the home screen at the end of every file; 1.40.1 fixed it ("iOS apps going on background while using maestro commands"), per github.com/mobile-dev-inc/maestro/issues/2456. So it depends on the version.
- The element tree can only be captured between pieces, not after every step.

**B. One long `maestro test` that waits on the runner (fallback).** At each site step, the generated Maestro file loops on a `runScript` that asks the runner over HTTP "done?", while the runner drives Playwright. The app never stops, but web failures have to be passed back into Maestro, and per-step element trees are still not available.

**C. Our own phone driver, no Maestro (dropped).** On iOS this means rebuilding what Maestro already does on top of XCTest, months of work before any map exists.

**The trial that settled it:** with the sample app, on the iOS simulator and then on the Android emulator, one at a time:
1. Through `maestro mcp`: three `run` calls in a row, with a Playwright step in between. Does the app stay on the same screen, without restarting or going to the home screen? How long does each `run` take?
2. Same check with two plain `maestro test` runs back to back, for comparison and for the replay files.
3. Is the `inspect_screen` JSON enough to read a saved value and to write a text diff between two screens?
4. Does React Native `testID` show up as Maestro `id` on the sample app's components on Android? (React Native sets it as a view tag, and some native components, such as native tabs, do not expose it to UiAutomator: github.com/software-mansion/react-native-screens/issues/4496.)

Rules: use D if (1) and (3) pass on both platforms. If D fails on a platform, use A if (2) passes, else B. Each answer goes into this document.

### 5.1 Results of the trial (2026-12-07): D is chosen

Maestro 2.13.0. iOS: an iPhone simulator. Android: an emulator with a Pixel 7 profile and Android 36 (device names from the run logs, not the result files). Both run release builds of the sample app (a debug build with the Expo dev client opens its launcher after `clearState`). Every number below was measured once, on one Mac.

| | iOS | Android |
|---|---|---|
| `maestro mcp` calls that worked | 16 of 16 | 16 of 16 |
| App process before and after the back-office step (1) | 73400 and 73400 | 7133 and 7133 |
| App back on the welcome screen (session lost) | no | no |
| Saved request id read from `inspect_screen` (3) | 1001, same as the API | 1001, same as the API |
| "Approved" shown after the back-office approval | 2.75 s | 2.26 s |
| `run`: register up to home (one call, the whole path) | 52.7 s | 66.8 s |
| `run`: send a request | 13.0 s | 22.4 s |
| `run`: one tap plus a wait | 2.5 to 2.7 s | 2.2 to 2.8 s |
| `run`: relaunch, log in, open profile | 17.6 s | 19.9 s |
| `take_screenshot` | 0.25 to 0.50 s | 0.21 to 0.59 s |
| `inspect_screen` | 0.14 to 0.16 s | 0.03 to 0.08 s |
| `testID`s expected on the visited screens and not found (4) | 0 of 25 | 0 of 25 |
| Plain `maestro test`: register file, then a file with one check (2) | 60.2 s, then 20.2 s | 69.0 s, then 10.6 s |
| App process across the two plain runs | 74050 the whole time | 7745 the whole time |

1. The app stays alive across `run` calls with a Playwright step in between, on both platforms.
2. Plain `maestro test` also kept the app alive between two files on 2.13.0, so A stays a working fallback and the replay files work.
3. `inspect_screen` is enough for saved values and text diffs. The text sits in different fields per platform: iOS puts a React Native `Text` in `a11y` (accessibility text), Android in `txt`. The runner reads `txt`, then `a11y`, then `val`. On iOS `expect: text` also takes `val`, what is written in a field, because the text of a field with a label is the label; an empty field's `val` is its placeholder (`hint`), read as nothing.
4. `testID` shows up as Maestro `id` on every visited screen on Android. Behind the 25 ids are several native classes (buttons, text views, view groups, a switch, an edit text), so the class does not matter for the sample. Native tabs are not in the sample, so issue 4496 was not tried.

By the rule above, D is chosen.

Found along the way, for the runner and the providers:
- A step can report "completed" and still miss: on iOS 26 the glass header covered the page, so a tap landed on the header. The sample was fixed; the runner should still check that the screen changed after a tap that should change it.
- Maestro `back` is Android only. On iOS the back step taps `id: BackButton`.
- On the web build, Expo Router keeps earlier stack screens mounted and hidden, so one `testID` can exist several times. The Playwright provider matches visible elements only.
- Not tested: the native photo picker, native tabs, a real device, and runs longer than one flow.

### 5.2 The engine on the 12 sample flows (2026-12-08)

`trazo run` with all 12 flows, twice per platform. The numbers come from the sample's store (`runs`, `flow_runs` and `steps`), read by a small script.

| | Web (390 px, headless Chromium) | iOS (simulator) | Android (emulator) |
|---|---|---|---|
| Flows that passed | 12 of 12, both runs | 12 of 12, both runs | 12 of 12, both runs |
| Steps that passed per run | 198 | 193 | 193 |
| Time per run | 79 s | 838 s | 885 s and 880 s |

- Web has 5 more steps because the photo uploads are `only: [web]`. On iOS and Android those flows go on without photos: the native photo picker is still not tested.
  - Later (final fixes, 2026-12-08): `upload` runs on iOS and Android too (6.3), and every flow uploads its photos on every platform: `new-request` and `case-happy-path` two photos each, and the registration flows the ID photo. So all three platforms now run the same steps.
- Before each phone run, the provider passed the conformance check (29 of 29 on each platform).
- One provider fix came from the device runs: `xcrun simctl io <udid> screenshot -` writes a file named "-" instead of writing to stdout, so the iOS screenshot goes through a temporary file.

### 5.3 The sample's 8 versions and the history check

The sample reads its version from the API at start (`GET /api/version`; the API starts at `SAMPLE_VERSION` or 1, and `POST /api/test/version` changes it), so one native build and one web build serve all 8 versions. Each change sits behind `version >= N` in the app or the sites, with a comment naming the catalog row. Flow files that change at a version live in `examples/requests/history/v<N>/`; `history/run.ts` lays v2 … v<N> over `flows/` and runs `trazo run --flows <that folder>`, and records each run's version in the store's `history.json`. The app has no default version: until `GET /api/version` answers it shows nothing and asks again, so a slow first fetch only delays the start. The API logs every read with the app's platform; after each run `run.ts` checks that every read by that platform's app got the version it asked for, and records the versions read (`appVersions`). A run whose app read another version, or none, is recorded as failed with the reason, and `check.ts` fails every row that uses it, as it does a run above version 1 recorded before the reads were (version 1 could not be missed: the old app fell back to 1 and the API served 1). `history/check.ts` asks `trazo diff --json` about each row of the catalog's versions table and prints whether Trazo reported what the row says.

Where the build differs from the catalog's wording:
- v2: the refresh bug is a list cached at the app's first fetch, on Android only; the 3-second polling alone would not fail, because "My requests" loads fresh when it opens.
- v7: on Android the screen stops scrolling and the office list gets a fixed height of one screen, so "Continue" is below the bottom edge; the long office name shows on every platform.
- v8: the `large-text` flow does not reach `appointment`, so the iOS clip is on the `request` screen's title, which it visits.

The check's results, 2026-12-08 (`node examples/requests/history/check.ts`, exit 0). Web ran versions 1–8 at 390 and 7–8 at 1280×800, all passing; iOS ran `case-happy-path` at v2 and `large-text` at v7 and v8, all passing; Android ran `case-happy-path` at v2 and v7 on the emulator, and both failed where the rows say.

| Version | The row says | Trazo reported | Pass |
|---|---|---|---|
| 1 | every screen and flow, first captures | web: run 20261208-052001-oc8k, ok, 12 flows<br>ios: run 20261208-040433-e5bn, ok, 12 flows<br>android: run 20261208-043823-04qj, ok, 12 flows | yes |
| 2 | case-happy-path fails on Android at the "Needs info" step; iOS and web pass | android: failed at step 25 mobile/my-requests: Expect 1: #request-status-1001 reads "", not "Needs info".<br>ios: ok<br>web: ok | yes |
| 3 | text change and color change on new-review | new-review: changed: "Send" became "Send request" (group); looks different: group "Send request"; Moved group "Send request" left 33 | yes |
| 4 | photos line moved and "Urgent" switch added; masked chat time gives no region | new-review: changed: Moved group "2 photos" up 66 (review-photos); 2 elements shifted down 33 together<br>new-details: changed: Added group (details-urgent); Added group "Urgent"; 2 elements shifted down 36 together<br>chat v4 → v5: same, same; masked; 0 with a region on the mask; 0 that report the time | yes |
| 5 | possible merge 3 → 1; rename by similarity | possible-merge mobile/intro-1, mobile/intro-2, mobile/intro-3 → mobile/intro<br>renamed mobile/your-details → mobile/about-you | yes |
| 6 | screen gone; new screen on a branch; site change | tutorial: removed<br>not-approved-why: added<br>bo-reject: changed: Added text "Category"; Added textbox (reject-category); 3 elements shifted down 28 together | yes |
| 7 | possible split 1 → 2; Android-only regression | possible-split mobile/contact → mobile/phone, mobile/email<br>android: failed at step 32 mobile/appointment: The step: Failed to run flow: Element not found: Id matching regex: location-continue.<br>web case-happy-path v7: ok | yes |
| 8 | web-only change at a second web profile; accessibility regression on iOS | home at 1280: changed: Added group (home-requests-pane); Moved group "My requests" up 127 and right 65; Moved group "No requests yet" up 192 and right 632 (home-empty); Moved group "New request" left 316; Added group "My requests"; Moved group "Profile" left 316<br>home at 390: same<br>ios request: changed: 5 elements shifted up 13 together; looks different: group "Request #1001" (10 places); moved up 10 px: group "Request #1001" (3 places); moved up 10 px and left 5 px: group "Request #1001" | yes |

### 5.4 A full app (2026-12-09)

One client app built for iOS, Android and the web, with a staff site, ran 16 flows twice on each platform, against a backend on a local test database that each flow resets first (`call`). The numbers come from the store (`runs`, `flow_runs`, `steps`).

| | Web (headless Chromium) | iOS (simulator) | Android (emulator) |
|---|---|---|---|
| Time per run | 6.0 and 6.1 min | 25.0 and 24.8 min | 22.3 and 22.2 min |
| Mean time per step | 1.6 s | 6.4 s | 6.1 s |

- Typing used to erase a fixed 500 characters before each text; on the phones that was most of the run. Typing now erases what the field shows: iOS went from 39.1 and 37.6 min (10.1 and 9.7 s per step) to 25.0 and 24.8 min, and Android from 49.1 min (13.5 s per step) to 22.3 and 22.2 min, with the same steps.
- The still-screen wait reads the tree, so it does not see a change that leaves the tree as it is: a keyboard that moves between the tree read and the screenshot, or a progress bar in the middle of its animation. On the web, CSS animations run to their end before the screenshot; the phones have no equivalent yet.
- What Trazo does since these runs, each with its test: a `call` may set its own timeout; the iOS status bar row is masked whole, Dynamic Island included, and its Cellular item is the system's too; iOS Live Text over an image is left out of the tree diff; on iOS an empty child does not make a labeled element a group; and on the web an element at opacity 0 is left out of the tree, except a form field (a transparent PIN field over drawn boxes).
- On iOS the simulator's notification service does not answer for about 5 minutes right after it boots, and not at all while the Mac's screen is locked. An app that waits for the notification permission's status shows nothing until it does.

## 6. Design

### 6.1 Concepts

- **Project:** one product. It declares its targets in `flows.config.yaml`.
- **Target:** something a step acts on. Three kinds:
  - `app`: one app that runs on several platforms. It declares an iOS bundle id, an Android package, a deep-link scheme and the URL of its web build. A run picks the platform (`--platform ios|android|web`). App steps compile to Maestro on iOS and Android, and to Playwright on web.
  - `site`: a web-only site, such as a back office. Always Playwright.
  - `backend`: a base URL for HTTP calls and/or shell commands.
  A project can have several of each kind (for example two back offices). Each target has a name in `flows.config.yaml`, and steps refer to it by that name.
- **Screen:** a named state that a step ends on, unique per target (`<target>/<name>`). The same app screen on iOS, Android and web is one screen, with one capture per device profile (6.5). A bottom sheet or modal that matters is its own screen.
- **Flow:** an ordered list of steps. A flow can start where another flow passed (`from:`) and can run another flow inline (`use:`). Forks in the map come from flows that share a start and then diverge.
- **Run:** one execution of one or more chosen flows, at one point in time, against one set of commits.
- **Environment:** where a run happens, such as a local stack or a shared test server. A config may name environments under `environments:`; each one says only what differs: fields of existing targets (`targets:`, such as another `url` or `web`; it cannot add a target), which servers a run starts (`servers:`, names from the top `servers:`; left out, all of them; `[]`, none), and `values:` every flow knows from its first step, as if saved. A value is text or `{ fromEnv: NAME }`, read from that environment variable when the run starts; a missing variable stops the run before any flow, and so does a `fromEnv` value under 8 characters, because secrets are hidden by their text (6.4). Exactly one environment is `default: true`, the one a run uses without `--env`; one marked `protected: true` (production-like) cannot be the default. Each environment has its own store (6.5). A config without `environments:` works as before. The config's own environment errors (no default or two, a protected default, a target or server that does not exist, `build:` on a site or backend) are reported with their line, like schema errors.
- **Build:** an app target may name the iOS `.app` and the Android `.apk` to install when a phone session starts (`build: { ios, android }`, relative to the config's folder); an environment can name other builds. `store:`, `repos:` and `build:` paths may start with `~/`, and a `repos:` folder may name a variable as a shell does (`${OTHER_DIR:-~/code/other}`), so a run whose servers use another checkout records that checkout's commit.
- **Devices:** whether a run may use a physical phone is the project's choice: `devices: { physical: refuse }` at the top of the config makes an Android run refuse any device that is not an emulator (6.3); the default is `allow`. iOS runs on simulators only in any case. An app target's `resetKeychain: true` (default false) wipes the iOS simulator's keychain before each flow (6.4).
- **Redact (exports only):** `redact: [{ target, screens?, text }]` at the top of the config, or in an environment (whose list replaces the top one), names text `trazo publish` hides: every match of `text`, a regular expression, in the elements of the target's screens (`screens` left out: all of them). The export paints it over in the screenshots and writes `█` in the model (6.9); the store and `trazo serve` keep the originals. A rule naming a target that does not exist, a `text` that is not a regular expression or that matches empty text is a config error with its line.
- **Publish cut (exports only):** `publishSince: <run id | ISO date-time>` at the top of the config, or in an environment (whose value replaces the top one), is the first run `trazo publish` writes; `--since` overrides it. Older runs, and the labels and acceptances that name them, are left out of the export (6.9).
- **Publish address (exports only):** `publishUrl: <http or https address>` at the top of the config, or in an environment (whose value replaces the top one), is where the export will be served. `trazo publish` then writes the link preview's picture, `preview.jpg` (the export's own whole map at 1200 × 630, taken through the web provider), and `og:url` and `og:image` tags with absolute addresses; the title and description tags are written without it (6.9).
- **Start view:** `startView: <overview | map | review | flows | runs | agent>` at the top of the config is the view the viewer opens when its address names none, in `serve` and in exports; default `overview`. `map` opens the whole map fitted to every screen, also from a `#map` address without `flow=`, since a flow strip can be empty in an export.
- **Network (web only):** `network: { allow: [127.0.0.1, localhost] }` at the top of the config makes every web run abort each request to a host not on the list (6.3); left out, nothing is blocked. Hosts are exact names or IPs, with no scheme, path or wildcard; a port is ignored. Maestro runs cannot block, so the key does nothing for the app on iOS and Android.

### 6.2 Flow format (the IR)

One YAML file per flow, validated against a JSON Schema that the library publishes. Every step names its target. Consecutive steps on the same target form a piece (see 5.A).

```yaml
# example/flows/requests/request-approved.flow.yaml   (folder "requests" = the category)
name: request-approved           # short name, for commands and agents
title: Person sends a request and sees it approved   # shown in the viewer
description: The user sends a request, an agent approves it, the user sees it as approved.
from: register@home              # start where the "register" flow reaches "home"
# targets (from flows.config.yaml): mobile = app, backoffice = site, api = backend
steps:
  - on: mobile
    screen: new-request          # the screen this step ends on
    do:
      - tap: "New request"
      - type: { into: "Title", text: "Broken window" }

  - on: mobile                   # a file input on web, the system photo picker on a phone
    screen: new-request
    do:
      - upload: { into: "Add photo", file: "fixtures/window.jpg" }

  - on: mobile
    screen: request-sent
    do:
      - tap: "Send"
    save:
      requestId: { textOf: { id: "request-id" } }

  - on: api
    call: { method: POST, path: "/test/requests/${requestId}/assign" }

  - on: backoffice
    screen: request-detail
    open: "/requests/${requestId}"
    do:
      - click: "Approve"

  - on: mobile
    screen: my-requests
    do:
      - tap: "My requests"
    expect:
      - visible: "Approved"
    mask:
      - id: "last-updated"       # not counted in diffs
```

Rules:
- `screen:` is required on every app step that ends on a screen, on every platform, so the same screen is one node whether it ran on iOS, Android or web (each screen has a name; Maestro cannot read the app's route without code inside the app, and v1 asks for none). On site steps it is optional: the default is the URL path with ids replaced by `:id`, and the author can override it. Two steps that name the same screen are the same node on the map.
- Actions are a small shared vocabulary: tap/click, type, scroll, swipe, back, open, upload, wait, plus expect (visible, not visible, text equals). On an app target every action must work on iOS, Android and web. An action that a platform does not support is a validate error, unless the step limits itself with `only: [platforms]`. Native-only moments (the camera, a system dialog the app opens) go in `only:` steps. Picking a photo or a file is `upload` on every platform: a file input on web, on iOS and Android the system picker the app opens, the photo picker or, with `picker: files`, the Files picker (6.3). `wait` takes a selector (`for`, with `timeout`), or, as built for a product that waits on a clock (a cache that only refetches after so many seconds, with realtime off in the run), a plain pause `ms` (1 to 120000): Playwright waits that long; Maestro, which has no pause, waits optionally for an id no screen has. Prefer `for`. As built 2026-12-10: `longPress: <selector>` holds an element long enough for a long-press handler (as built 2026-12-11, `longPress: { on: <selector>, hold: <ms> }`, 1 to 60000, holds it that long, for a handler that measures the hold: a recorder that starts on a long press and stops on release; `hold` goes with `on` and the selector goes inside `on`), and `swipe` also takes `{ on: <selector>, direction }`, a swipe that starts on the element's center and ends at 90 % (right, down) or 10 % (left, up) of the screen, as Maestro 2.13 does (`AndroidDriver.kt`, `IOSDriver.kt`); so an element near the right edge moves little to the right. A bare direction still swipes the screen. As built 2026-12-10: two phone-only actions, `notify: { payload, app }` (deliver a notification, with the app in the background or closed) and `tapNotification: <text>` (tap it); the web provider does not list them, so a step that can run on the web fails `validate` (6.3, Maestro, Notifications).
- `open:` on an app target takes a path. It becomes `<scheme>://<path>` on iOS and Android and `<web build URL>/<path>` on web (Expo Router uses the same paths on all three). On a site it is a URL path.
- Selectors are visible text, accessibility id or test id. With React Native's `testID`, one id usually works everywhere: `accessibilityIdentifier` on iOS (Maestro `id`), `data-testid` on the web build (Playwright `getByTestId`), and on Android a view tag that most components also expose as Maestro `id`, but not all (5.1). A step can give a text fallback for those. As built (2026-12-31): `{ contains }` is a piece of a text, for an element that says more than the flow knows (a chat bubble read as one element, with its time); it names the smallest element that holds it, Maestro gets it as `.*<escaped>.*`, and a blank piece names nothing.
- `save:` stores a value. `${name}` uses it in later steps, on any target and platform. In a `run:` command each value goes in as one quoted shell word, so write `${name}` bare, not inside quotes; a value with spaces, quotes or `;` stays data, and one that starts with `~/` names the home folder, as in an `upload`'s `file`.
- A backend step gives up after a time: a `call:` after its `timeout` in ms (60 s when left out; up to 600000, for a call known to be slow, such as a test database reset on a loaded machine), a `run:` after 120 s, when the command and everything it started are stopped and the step fails.
- `type` empties the field before it types. On iOS and Android it taps the field, reads the screen, and erases as many characters as the field shows, its text or its hint, counting what is inside it (Maestro's `eraseText`, which erases 50 when not told a count, and has no command that empties a field of any length). Each character is a key event: on an Android emulator a fixed 500 took 30 s to 2 min per field, and made Maestro's device server miss its 120 s deadline. When the field is not found by its id or the screen cannot be read, and in the replay file, it erases 500. A field that does not show its value in the tree (a secure field whose tree holds not even the dots) counts as empty: nothing is erased, and the text is added to whatever the field held. Maestro runs `${…}` in a command's text as JavaScript, so on iOS and Android a text that holds `${` is typed in pieces cut between `$` and `{`, and comes out as written.
- `replaces: [a, b, c]` on a step says this screen replaces those older screens. It is a hint for the diff (6.7).
- `route: /requests/[id]` on an app step that names a `screen:` says which of the app's routes that screen is, for coverage (6.9): phones record no URL. Optional; a parameter can be written as `[id]` or as a value.
- `mask:` lists elements or rectangles that the pixel diff ignores on that screen. As built: a selector masks every element it matches, not only the first (a list repeats its ids, such as a time on each row); a node under a mask reports no tree change either (6.6).
- `environments: [name, …]` on a flow lists the environments it may run on besides the default. Without it, a flow runs only on the default environment; a run on one it does not list stops before any server starts: "The flow `x` does not list `staging` in `environments:`; it runs only on `local`." A protected environment runs only when the flow lists it and `--env` names it (it is never the default). Validate counts as saved every value that all the environments the flow may run on give.
- `localStorage: { key: value }` on a site step, or on an app step with `only: [web]`, writes those pairs into the page's storage before the step's `open` (or reloads the page when the step has none), on the target's origin. It sets a session from a backend call (`save:` a token, then write it) without signing in through the page. Elsewhere it is a validate error: on a backend step, and on an app step that can run on a phone.
- `use: <flow>` runs another flow inline. `from: <flow>@<screen>` runs that flow up to that screen first: up to the first step that ends on it and runs on the platform, so a step whose `only:` leaves the platform out does not count. Validation reports each platform the flow has steps for where that flow never reaches the screen. A run skips a flow none of whose own steps runs on its platform, and names it in the summary and `run.log` with nothing in the store: running only its `from:` flow there would count as a pass. Cycles are a validation error.
- `permissions: { <name>: allow | deny | unset }` on a flow (as built 2026-12-10, off when left out) gives the app what a person can refuse, at the flow's start. Names: `camera`, `contacts`, `location`, `microphone`, `photos`, `calendar`, `notifications`, the ones Maestro maps on both phones; another name is a schema error. `unset` is a new phone's state: the app never asked, so the system asks when it does. Only the flow given to `trazo run` sets them, at its app's relaunch (`Session.relaunch({ permissions })`, app targets only, not sites); a flow it pulls in through `from:` or `use:` runs with them, and `validate` warns on a flow with `permissions:` that another flow pulls in. The next flow starts from the default again. `validate` also warns on `notifications` in a flow with iOS steps. Provider detail in 6.4 (device prep).
- As built 2026-12-12: `fontScale: <n>` on a flow (0.8 to 3.2, a multiple of the default text size) sets the phone's system text size for that flow, the same way: only the flow given to `trazo run`, at its app's relaunch (`Session.relaunch({ fontScale })`), the next flow at the device's own size again, and `validate` warns on one that another flow pulls in or that has no app step. iOS has categories, not a number: the one whose Body size (Apple's Dynamic Type table, 17 pt at `large`) over 17 is nearest, the larger on a tie, through `xcrun simctl ui <udid> content_size`; Android takes the number, `settings put system font_scale`. The web has no system text size: `trazo run` refuses the flow there (exit 2), and large text on the web is tested with a narrow `--viewport`. Its captures go under the profile `<device profile>-text<percent>`, so a large-text capture is never compared with the same screen at the default size. Not yet run on a device when written.
- `capture: false` on an app or site step (as built 2026-12-10; captured when left out): nothing of the screen after the step is read or kept (6.4). For a system screen that shows a person's data, opened and closed in that one step.
- `needs: [name, …]` on a flow (as built with the speed design, 2026-12-10) lists the values it reads that the flow pulling it in through `use:` or `from:` saves, such as a shared sign-in each caller feeds from its own seeded record. Validating the flow on its own counts them as saved; at each use the caller must save them before, as for any value. A name no step reads is a warning. `trazo run` refuses such a flow before anything starts and names the flows that run it: "`sign-in` needs `account`, `pin` from a flow that uses it; run one of those: …". A shortcut (speed spec 3.2) may need only what its flow needs.

### 6.3 Providers

The engine never calls Maestro or Playwright directly. It talks to **providers** through one interface. Maestro and Playwright are the only v1 providers and the goal, but a provider for Selenium / WebDriver, raw ADB, `xcrun simctl` or the Chrome DevTools Protocol must be addable later without touching the format, runner, store, diff or viewer.

Interface, in `packages/provider-api` (TypeScript; the shape is the decision, not the names). As built:

```ts
type Platform = "ios" | "android" | "web";

interface ProviderInfo {
  name: string;                 // "maestro", "playwright"
  version: string;              // of the underlying tool
  platforms: Platform[];
  actions: string[];            // action kinds it can run: tap, click, longPress, type, scroll, swipe, back, upload, wait, open, notify, tapNotification
  selectors: ("text" | "id" | "contains")[];
}

interface StartOptions { device?: string; runDir: string; log: (line: string) => void; configDir: string; physical?: "allow" | "refuse"; network?: { allow: string[] } }

interface Provider {
  info(): Promise<ProviderInfo>;
  start(target: TargetConfig, platform: Platform, opts: StartOptions): Promise<Session>;
}

interface StepResult { ok: boolean; error?: string; ms: number; url?: string; log?: string[] }

interface Session {
  profile: string;                                         // "ios-iphone-17-pro", "android-pixel-7", "web-390", "site-1440"
  relaunch(start?: { permissions?: FlowPermissions }): Promise<void>; // start of each flow: the app fresh, a site logged out; an app gets the flow's permissions (6.2)
  step(step: ResolvedStep, values: Record<string, string>): Promise<StepResult>; // `open`, `do` and `expect` of one step
  screenshot(): Promise<Uint8Array>;                       // PNG
  tree(): Promise<ElementNode>;                            // normalized element tree
  read(selector: Selector): Promise<string>;               // for save:; '' when the element has no text
  replay(steps: ResolvedStep[]): { file: string; content: string } | undefined; // a standalone file, if the provider has one
  blocked?(): Record<string, number>;                      // web, with `network.allow`: requests aborted so far, by host
  stop(): Promise<void>;
}

interface ElementNode {
  role: string;
  text?: string;
  id?: string;
  bounds?: [x: number, y: number, w: number, h: number];
  children: ElementNode[];
}
```

- `relaunch()` is the one addition to the first shape: each flow starts from a clean app, and within a flow the app is never restarted. The anti-goal "the app visibly restarts in the middle of a scenario" is about a scenario, which is one flow.
- The tree helpers every provider shares live in `provider-api` too: `collapse` (drops nodes with no text and no id that have one child or none; every named node stays, in order), `findBy` (id first, then the whole text ignoring case), `textOf` and `toText` (one indented line per node, for logs and text diffs).
- `flows.config.yaml` picks the provider per platform. Default: `ios: maestro`, `android: maestro`, `web: playwright`.
- `validate` checks every action and selector against `info()` of the providers configured for the platforms the flow can run on.
- Each provider normalizes its own element tree into `ElementNode` (dropping volatile refs). Nothing downstream ever sees Maestro JSON or Playwright ARIA YAML.
- A **conformance suite** (a fixed set of flows over the sample app in `packages/provider-api/conformance/flows/`; each step's `landmarks` are what its screen must contain) defines a working provider. A new provider is done when every check of `runConformance` passes on its platforms.
- Providers are separate packages (`provider-maestro`, `provider-playwright`). The core depends only on `provider-api`.

The two v1 providers:
- **Maestro** (iOS, Android): holds one `maestro mcp` process per session (approach D). `step` sends the step's actions as raw Maestro YAML through `run`: one call for the step, except that an action whose selector is `{ id, text }` runs in its own call, so that only it is retried with the text when the id is not found. Text and ids are escaped, because Maestro matches them as a regular expression on the whole value, ignoring case. `expect.text` is checked by reading the tree. `tree` uses `inspect_screen` (text from `txt`, else `a11y`, else `val`; role from the Android class); `read` searches that tree. `replay` writes a plain Maestro flow file. As built:
  - `screenshot` comes from the device, not from Maestro: `xcrun simctl io <udid> screenshot` on iOS and `adb exec-out screencap -p` on Android. Maestro 2.13.0's `take_screenshot` answers a JPEG scaled down to 2000 px, and the store keeps lossless images for the pixel diff.
  - `start` needs `--device`, checks that the simulator is booted or the device is on adb, refuses a Maestro version outside 2.13 to 2.x, and prepares the device. With `devices: { physical: refuse }` it refuses an Android device that is not an emulator: one whose `getprop ro.boot.qemu; getprop ro.kernel.qemu` prints no line `1` and whose serial is not `emulator-<port>` ("<serial> is a physical device, and the config says `devices: { physical: refuse }`."). When the target names a `build:` for the platform, `start` installs it right after that check, before the prep (`xcrun simctl install <udid> <path>`, `adb -s <serial> install -r <path>`), and logs `installed <file> (<size>, modified <date>)`; a missing file fails the session start with its path. Then it prepares the device (6.4: status bar, Android error dialogs), which `stop` undoes. Profiles are `ios-<simulator device type>` and `android-<ro.product.model>`.
  - As built 2026-12-12: `file` may name a file outside the repo, absolute or from the home folder (`~/…`), or come from a value (an environment's `values:`), for files too large to commit, made in a cache folder by a backend `run:` step before the upload or by hand. `validate` warns, not errors, when such a file is not there yet; when it is still not there as the step runs, the step fails saying so and how it comes to be made.
  - `upload: { into, file }` picks a photo through the system photo picker, as seen with Maestro 2.13 and `expo-image-picker` on an iOS 27.2 simulator and an Android API 36 emulator. `file` is relative to the config, as on web. The provider writes a fresh copy of the file into the run folder (`media/`), because the photo library dates a photo by its file and the picker shows the newest first; then it adds the copy with Maestro's `addMedia`, taps `into`, and picks the newest photo: on iOS the first grid cell (`id: PXGGridLayout-Info`, index 0), which returns to the app; on Android the first "Photo taken on …" photo, then "Done". Each upload gets its own copy, also two uploads of the same file in one step. On Android a photo reaches the picker late, at times many seconds after `addMedia`: the photo library has to find the file (on the emulator, once not yet after 15 s), then the picker's own copy of the library has to catch up (once, an older photo still first after 15 s; in another run the pick took that older photo). So before the pick on Android the provider has the media provider scan the file when the library lacks it and bring the picker's copy up to date (`adb shell content call --uri content://media --method scan_file` and `--method sync_providers`, both answered on the API 36 emulator), and waits (up to 15 s) until the picker's newest label is the new photo's minute and it shows as many photos of that minute as the library has, read with `adb shell content query` (`picker.ts`); the labels are to the minute, so the count tells a stale picker from a photo added the same minute. The Android picker has labels and no ids, in its own language, so the device prep sets the picker apps alone to English through Android's per-app languages (`cmd locale set-app-locales`, Android 13 and later) and `stop` puts back what they had: the step works whatever the device's language, and the app under test keeps its own. Checked on the API 36 emulator with the device in Spanish (es-ES). On Android 12 or older there are no per-app languages; when the English labels are not found, the step fails saying so. The arrival check and the screenshot are as for any step. The replay file adds the original file; on iOS it says to copy it first.
  - `upload: { into, file, picker: files }` picks the file in the system Files picker instead, for an app that opens it (`expo-document-picker`: `UIDocumentPickerViewController` on iOS, DocumentsUI on Android). `picker` is `photos` when left out; the web ignores it (a browser has one file chooser). The flow says which picker, because the app decides it and the screen before the tap does not tell. The fresh copy in `media/` gives the file a unique name, and the picker takes the file by that name. Later (2026-12-10): the copy keeps the file's own name (`media/<ms>-<n>/<name>`), because the app under test shows the picked file's name and the web shows the real one, while a numbered name showed a new text in the diff every run. It is numbered (`<ms>-<n>.<ext>`) as before when the device already has a file by that name where Trazo puts it, ignoring case as Maestro's match does (iOS: On My iPhone, read from the Mac; Android: `[ -e /sdcard/<folder>/<name> ]` and `content query --uri content://media/external/file --where "_display_name LIKE '<name>'"`, since Recent lists the whole library; an answer other than `No result found.` counts as taken), when an earlier upload of the session took the name for another file (later, 2026-12-10: the same file again keeps the name and its copy is picked again, because two flows of one run sent the same document and the second showed a numbered name; on Android a photo is still numbered, since `addMedia` would add a second photo by the name), or when the name fails the check `stop` removes by; the run log says which. iOS never copies over an existing file (`COPYFILE_EXCL`). The photo picker keeps the numbered name: it picks the newest photo, not a name, and the Android wait finds the new photo by its name in the whole photo library, where a common name could be an older photo. Run on devices on 2026-12-10: in a later product, two flows of a round upload the same PDF; before the same-file rule the second copy was numbered (iOS runs `mzje`, `xoff`; in `xoff` the app's bubble showed the number), after it both keep the name (iOS `0i7m`, `6owo`; Android `d3rz`, `iiss`). Measured on 2026-12-10 with Maestro 2.13, an iOS 27.2 simulator in English and an Android API 36 emulator:
    - iOS: the provider copies the file into the simulator's On My iPhone, the `File Provider Storage` folder of the Files app's `group.com.apple.FileProvider.LocalStorage` group (`xcrun simctl get_app_container <udid> com.apple.DocumentsApp groups` lists it; asked for the group by name, simctl fails). Then it taps `into`; the picker opens on "Recents"; "Browse" opens On My iPhone, where each file is a cell with the id `<name without extension>, <extension>` ("proof-1, png"); tapping it picks the file and returns to the app. When the cell does not show after "Browse" (a picker last left on the list of places; not seen), it taps "On My iPhone" and looks again, up to 15 s. "Browse" and "On My iPhone" follow the simulator's language, so the simulator must be in English, and the step's failure says so. `stop` removes what the run put in On My iPhone; a run killed with `kill -9` leaves it there. The replay file picks the original file by its name and says, at the top, the commands that copy it into On My iPhone first.
    - Android: `addMedia` adds the copy to the photo library, as for a photo; the provider waits (up to 15 s) until the library has it, scanning it when it does not (`picker.ts`), because the picker opens on "Recent", which lists the library's files. Then it taps `into` and taps the file by its name (`id: android:id/title` with the name as `text`), waiting up to 15 s for it; that picks it and returns to the app. The name does not depend on the language, so DocumentsUI needs no language of its own. Not handled: a picker that opens on another place than "Recent" (not seen). As built 2026-12-10: a file that is not an image `addMedia` takes (`.png`, `.jpg`, `.jpeg`, `.gif`; Maestro 2.13's `MediaExt` also has `.mp4`, but the library wait reads images only) is pushed instead (`adb push` to `/sdcard/Download/<name>`), scanned (`content call … scan_file`), and waited for (up to 15 s) until `content query --uri content://media/external/downloads` lists it. Seen on the API 36 emulator with a synthetic `.pdf` and `.docx`: the library lists a pushed and scanned file at once, and DocumentsUI's "Recent" shows it by its name in `android:id/title`, in English and in Spanish alike, so the pick is the same as for a photo and DocumentsUI needs no language of its own. `stop` removes every file `upload` put on the device in the session, by the names it made: the pushed files in Download and the `addMedia` photos in Pictures, also those of the photo picker, each with its media library row (`content delete … --where "_display_name='<name>'"` and `rm -f`); a run killed with `kill -9` leaves them. As built later, 2026-12-10: the row is deleted by its path, `--where "_data='$(realpath '/sdcard/<folder>/<name>')'"`, as the scan wrote it, since a copy keeps its file's own name and a file of the app's by that name in another folder would have lost its row too. The replay file says, at the top, the commands that push and scan each pushed file first. The sample's `attach-document` flow attaches a synthetic PDF (`mobile/fixtures/make-document.mts` writes it) on the request's needs-info screen; the sample's flow was not run on a device, while a later product's flows pick a PDF and a `.docx` this way on the API 36 emulator (runs `d3rz`, `iiss`).
  - `longPress` is `longPressOn`, which holds 3 s on both phones (Maestro 2.13: `input swipe x y x y 3000` on Android, `longPress(x, y, 3000)` on iOS); with an `{ id, text }` selector it gets the usual text fallback. With `hold` (as built 2026-12-11; run on devices 2026-12-12: Maestro's swipe in place never released on iOS and reached Android as a tap; `adb shell input swipe x y x y <hold>` sent moves and a scrolling parent took the touch; `input motionevent DOWN/UP` held but the app never matched the UP to its press; so both phones refuse a `hold` with a message, and it runs on the web), Maestro 2.13 has no command: `longPressOn` takes no duration, and `swipe` takes an element only with a direction, which moves the finger off it. So the provider reads the screen (`inspect_screen`, every 500 ms up to 15 s) until it shows the element, and sends `swipe: { start: "x, y", end: "x, y", duration: <hold> }` from the middle of its bounds to the same point, in the tree's units (Android pixels, iOS points, the ones `swipe` takes). On Android that is `input swipe x y x y <hold>`, the gesture `longPressOn` itself sends; on iOS the driver's swipe (`IOSDevice.scroll` with the duration in seconds) to the same point. The replay file cannot read the screen: it holds with `longPressOn`, 3 s, under a comment that says so. An element `swipe` is `swipe: { from: <selector>, direction }` (Maestro's 400 ms default), with the same fallback; a bare direction is `swipe: { direction }` as before. As built 2026-12-10, and run on devices the same day: a later product's flow swipes a received chat bubble to reply and long-presses its own to open the app's menu, green in iOS runs `0i7m`, `6owo` and Android `d3rz`, `iiss`.
  - **Notifications** (as built 2026-12-10; run on devices the same day in a later product's rounds, ten on the Android API 36 emulator, the last two green and with the same screens): `notify: { payload, app }` delivers a notification to the app, with the app in the background (`app: background`) or its process ended (`app: closed`), and `tapNotification: <text>` taps it. Phones only: the web provider does not list them, so `validate` refuses a step that can run on the web. The step that taps names the screen it lands on, with `route:` and `landmarks:`, as any step.
    - iOS: `background` is Maestro's `pressKey: home`; `closed` is `xcrun simctl terminate <udid> <appId>` ("found nothing to terminate" counts as closed). The payload is written as it is to `<run>/notifications/<n>.apns` and sent with `xcrun simctl push <udid> <appId> <file>`; it must be a JSON object (the APNs body), checked by `validate` when it is literal and by the step when it comes from a value. Trazo never rewrites it, so the app's data is wherever the payload puts it (`expo-notifications` reads it from the payload's `body` key; with the data at the top level the tap opened the app and did not navigate). Seen on an iOS 27.2 simulator with Maestro 2.13 before building it: the banner shows for about 5 s and is not in the tree Maestro reads (neither by text nor in `hierarchy`), and a notification tapped in Notification Center did not open the app. So `tapNotification` taps the banner's place, `tapOn: { point: "50%,10%" }` (the banner's middle, 201,90 on a 402×874 pt iPhone 18 Pro), in the session's `maestro mcp`, `BANNER_SETTLE_MS` (700 ms) after the push, so the banner has dropped; one `run` with a tap takes about 3.1 s, and the Maestro CLI, which starts in about 15 s, cannot reach the banner at all. `validate` requires `tapNotification` right after `notify` in the same `do:` on iOS. The text cannot be checked before the tap: the step's result carries a `caveat` that the runner adds to any failure of the step, its arrival check too ("the notification … may not have been shown"). The notification permission did not carry over to the next flow's `clearState` launch. Later, 2026-12-10: the first push after a simulator booted showed its banner 5.5 s after the push, twice (the blind tap at 700 ms hit the home screen; later pushes showed within 0.5 s), and the banner is in `simctl io screenshot`. So `notify` keeps the band under the status bar (6 % to 16 % of the height, without the outer 8 %), once two reads agree, and `tapNotification` reads the screen every `BANNER_POLL_MS` until a fifth of that band changed (`banner.ts`, with sharp), up to `BANNER_WAIT_MS` (12 s), lets it drop `BANNER_DROP_MS` and taps; a banner that never shows fails the step without a tap. When the screen cannot be read the tap is blind, as before, and the caveat says so; after a seen banner it says Trazo saw it.
    - Android: the target's `notificationLink` (app only, with `{payload}` in it) is a link of a test build of the app that posts the notification itself; `{payload}` becomes the payload as UTF-8 in base64url without padding, and the link opens through the target's `scheme` with Maestro's `openLink`. The provider notes the app's `NotificationRecord` objects in `adb shell dumpsys notification --noredact` by their address, opens the link and presses home at once, so that an app which posts a few seconds after its link gets the notification in the background, as a real push arrives, and not through its foreground handling (in the later product's rounds, a notification posted with the app in front was hidden or dismissed by the app now and then). It then waits for a record that was not there before: a new notification, or one that replaced another with the same id (the count stays, the address changes). If none shows within 8 s (`REOPEN_AFTER_MS`) it opens the link and presses home once more, because an app still settling after a sign-in link a few seconds before can drop the next link, and waits up to 10 s more (else the step fails saying so). Any new record of the app counts, not only the notification the link asked for. With `closed` it runs `am kill <appId>` and waits up to 3 s for `pidof` to print nothing (else the step fails naming the pid). Never `am force-stop` (Maestro's `stopApp`): it also removes the app's notifications; `am kill` ends a process in the background and leaves them, as when the system reclaims it (seen on the API 36 emulator). `tapNotification` opens the shade (`cmd statusbar expand-notifications`), waits up to 10 s for an element whose text contains the given one (`.*<escaped>.*`) and taps it; the shade's rows are in Maestro's tree (`android:id/title`). This tests the app's handling of a tapped notification, warm and cold, and not the push service's trip, how the app's push library turns a remote message into the notification's data, nor the app's own drawing of a remote message.
    - After the tap the app is in front, perhaps started anew: no keyboard is assumed up, and the device prep runs again (a launch can bring the live status bar back). The replay file has a comment where the run delivered a notification (Maestro alone cannot) and where it tapped one, followed by the tap's Maestro commands.
- **Playwright** (web: the app's web build and sites): one browser context per session (390×844 at scale 2 for an app target, 1440×900 for a site; profiles `web-390` and `site-1440`). Every locator matches visible elements only, because Expo Router keeps earlier stack screens mounted and hidden on the web build. `tree` is a walk over the DOM in the page, not `ariaSnapshot`, because the ARIA snapshot does not carry `data-testid` and the ids must match the phone trees: visible elements only (5.4: an element at opacity 0, its own or an ancestor's, is hidden too, because a label that fades out stays in the page and was in one capture and not the next; a form field is not, because a transparent field over boxes drawn apart is where a person types a PIN; the iOS trees of that product had neither), role from the `role` attribute or the tag, text from a leaf's rendered text or an input's value, id from `data-testid`, bounds in CSS pixels. A screenshot runs CSS animations and transitions to their end first, an endless one back to its start (Playwright's `animations: 'disabled'`; 5.4): the still-screen wait reads the tree, and a fade leaves the tree as it is, so a capture caught a fading element half drawn in one run and whole in the next. `replay` writes a plain Playwright script.
  - **Password fields, never focused** (built in, no option): a focused `<input type="password">` turns on the operating system's secure input mode on some machines, also from headless Chromium, and that can block the window manager. So `type` into a password field (or a `<label>` whose control is one) sets the value with `HTMLInputElement.prototype`'s native `value` setter and dispatches bubbling `input` and `change` events, which React's controlled inputs read as typing; no `fill`, click, focus or key press reaches it. `tap`/`click` on a password field fails the step: "Trazo never taps a password field; type into it." After every action, and after a step's `open`, the provider checks `document.activeElement`: a password field the page focused itself (an `autoFocus`, a script) loses the focus at once and the step fails, naming it. The in-page functions live in `locate.ts`; the replay script carries their source, so a rerun by hand follows the same rule. The Maestro provider has no such rule: phones have no secure input mode to trip.
  - **`network.allow`** (6.1; as built, off when left out): every browser context the provider creates, at the session's start and at every relaunch, routes each request whose host is not on the list (`context.route` with a URL test, so the page's own requests, the popups it opens and their requests) to `route.abort('blockedbyclient')`, and with `context.routeWebSocket` (Playwright 1.48 and later) closes each WebSocket to such a host. Requests to listed hosts are not intercepted; `data:`, `blob:` and `about:` URLs pass. Each aborted request is one line, `blocked: <METHOD> <scheme>://<host><path>`, in the run log and in the step's console lines, with no query string and no body, since either can carry what a flow typed (a WebSocket is a `GET`). A blocked request does not fail the step; the page decides what happens. `Session.blocked()` counts them by host, and `trazo run` ends with `Network: N requests blocked, to <host> (n), …` (`blocked: { requests, hosts }` in `--json`); without the key there is no such line or field.
  - **Gestures** (as built 2026-12-10; run in a browser the same day: the same flow's swipe and long press, on a React Native Web build with Gesture Handler 3, green in web runs `h6yt`, `g0t9`): Playwright has no long press and no swipe. `longPress` is a click that holds the button 1 s (`click({ delay: 1000 })`), over the usual 500 ms handler, or `hold` ms when the flow says (as built 2026-12-11), and is refused on a password field as a tap is. A `swipe` moves the mouse from the element's center (scrolled into view first), or the viewport's for a bare direction, presses, moves in 12 steps to Maestro's end point (90 % or 10 % of the viewport) and releases, so a pan recognizer can follow it. Whether a product's gesture library reacts to the mouse is the product's: the sample's handlers are React Native core (`Pressable`'s `onLongPress`, `PanResponder`). The replay script does the same through its own `tapOn(locator, hold)` and `swipe(locator, direction)`.
  - **`localStorage:`** (6.2): the pairs are written with `page.evaluate` once `relaunch` has loaded the target's base (so the page is on its origin), before the step's `open`; with no `open` the page is reloaded. The replay script does the same. `info().actions` lists `localStorage`, so validate refuses it on a provider without it.

Backend steps are not a provider: the runner runs them itself (HTTP with `fetch`, or a command).

The replay files are written to the run folder, so a failure can be rerun by hand with `maestro test` or `node`.

### 6.4 Runner

- Order: resolve `from:` and `use:`, cut the result into pieces, run them in order, stop at the first failure (the rest is marked "not run").
- Keeps the app alive for the whole run: one simulator or emulator and one `maestro mcp` process on iOS and Android; on web, one browser context at a phone-sized viewport that stays open between app pieces. Each site gets its own browser context.
- Records for each step: target, platform, screen, screenshot, element tree (iOS and Android: `inspect_screen`; web: a walk over the DOM, see 6.3), route or URL, duration, result, error and the last log lines.
- Records the commit of every repo the project lists in its config (`git rev-parse HEAD`, branch, dirty yes or no).
- The flows to run are given by name. `--from`/`--to` run a slice of one flow (useful for agents).
- **Servers:** the config's `servers:` lists what a run needs (name, shell `command`, `ready`, optional `timeout` and `platforms`). `ready` is a URL, where any answer below 500 means the server is up, or `{ url, status, contains }`: `status` (100 to 599) must equal the answer's status, and `contains` (plain text, not a pattern) must be in the first 64 KB of its body; with neither, the object means the same as the URL. Each look waits at most 2 s. A server whose `ready` gets the expected answer before the run starts it is used as it is, and the log line `server <name>: already up at <url> (pid N in <folder>)` names the process that answered. When something answers there below 500 but not as expected, the run stops before any flow (an error that ends the run, below): `Something else answers at <url> (pid N in <folder>): status 404, but the config expects status 200 and a body that contains \`"ok":true\`. Stop it or change the port.` When nothing answers, or the answer is 500 or more and not the expected one, the run starts the command and waits for the expected answer up to `timeout` (default 60 s); the timeout error says what it answered last. Only the servers a run started are stopped at its end. With environments, only the servers the run's environment lists are considered.
- **Values and secrets:** each flow starts with its environment's `values:`, then adds what its steps save. A `fromEnv` value is a secret: the run log, the replay files, step errors and URLs in the store, the stored element trees (a field's value is in the tree) and `--json` output show `<secret NAME>` instead, NAME the variable. Hiding is by the value's text, so a secret under 8 characters is refused when the environment loads: a 4-digit PIN would hide every `1234` in the log. Also hidden: the URL-encoded form of a value (`a%40example.test`). A replay file reads a typed secret from the environment instead (`process.env.NAME` on the web, `${NAME}` with `maestro test -e NAME=…` on phones). Two places are not hidden: a screenshot shows a secret typed into a field that is not a password field (give that step a `mask:` on the field), and a local server's own log (`server-<name>.log` in the run folder) holds whatever that server prints. The run log's first line names the environment. Trazo also checks the flows a run pulls in by `from:` or `use:`: each must list the environment too, and `validate` says so on the `from:` or `use:` line.
- **Device prep** before the first step and again after every provider call that may reset it: iOS status bar frozen (`xcrun simctl status_bar override`, time 9:41, full battery and signal), Android demo mode, permissions the flow needs granted up front, Android error dialogs hidden. This removes most noise before any mask is needed. *(Idea from screenmap.)*
- **Arrival check:** each screen has 2–5 `landmarks` (stable texts or ids). They are taken from its accepted capture by default, and the author can override them. After a step that names a screen, the runner checks the landmarks in the element tree. If they are missing, the step fails as "landed on the wrong screen" instead of saving a wrong capture. *(Idea from screenmap, which uses OCR for this; we have the element tree.)*
- **Interrupted runs:** on Ctrl-C or SIGTERM the run marks itself and its current flow `interrupted` in the store at once, keeps the steps already done (each step is written when it ends), then stops its sessions and servers as at a normal end, and exits 130 (SIGINT) or 143 (SIGTERM); a second signal leaves at once. The run also records its process id, so a run cut off with no chance to write (a kill -9, a crash, a power-off) reads `interrupted` once that process is gone, and never `running`; a run stored before the pid was recorded reads `interrupted` too. The pid is looked up on the machine that reads the store, so a run counts as running only while a process with that pid lives there and started no later than the run.
- **The capture waits for a still screen:** the landmarks can be there in the middle of a transition (on Android the screen before it and its keyboard were still sliding out in one capture, 2026-12-08). So before the screenshot the runner reads the tree again every 150 ms until two reads in a row are the same, bounds included, for up to 3 s; a screen that never stands still (a clock, a spinner) is captured as it is, and the run log says so.
- **Errors that end a run:** `interrupted` is only for signals and dead processes. A run whose own process stops on an error that is no step's failure (a store write, a full disk, a bug) is `failed`: the step under way is written as failed with `The run stopped here: <error>`, its flow is `failed`, and the CLI prints the error. A step whose screen cannot be read for the arrival check, or whose screenshot or tree cannot be saved, fails with that reason, so an `ok` step always has its capture.
- **Steps never captured** (as built 2026-12-10, off when left out): `capture: false` on a step is for a system screen that shows a person's data (a contacts or location picker); the step opens and closes it. For such a step the runner never calls `tree()` or `screenshot()`: no arrival check, no still-screen wait, no status match, no deep-link guard, and nothing on a failure. A `save:` there fails the step. Since it names no screen, the next named step keeps the arrival baseline of the step before it, so it must still change the screen, unless it names that same screen. The step row is stored with its result, duration and error and no image or tree, and `steps.captured` is 0 (NULL for every other row; an older store gets the column on open); the viewer shows "Not captured (capture: false)" where its image would be, and the run log says `<flow> step N: not captured (capture: false)`. `validate` refuses `screen:`, `landmarks:`, `mask:`, `route:`, `save:`, `expect: status` and `expect: text` on it (`text` would put what an element reads in the step's error), and `capture:` on a backend step; `expect: visible` and `notVisible` stay, checked in memory. The providers keep the screen out of the step's error: the Maestro provider's `expect.text` and Android photo-picker failures name the selector only, and the web provider keeps only the first line of a failure (a locator's call log can quote the page) and leaves out the page's console. The replay files keep the step's commands, with a comment above them: run by hand, `maestro test` saves a failed command's screenshot and the screen's tree under `~/.maestro/tests`, so that run's folder is deleted after a failed hand run (leaving the step out would make the replay go elsewhere).
- **Deep-link guard:** when a step opens a path with parameters, the provider can also open the same route with an impossible parameter once per run. If both captures look alike, the capture is marked "not-found" instead of being trusted. *(Idea from screenmap; optional per target.)*
- As built (device prep): once, when the session starts, the iOS status bar is overridden (9:41, full battery and signal) and Android enters demo mode with the same values, except that it shows no mobile signal and no notification icons (2026-12-14: on API 36 demo mode's `mobile show` drew a signal whose bars kept changing and `notifications … visible false` left the icons, so 71 % of the pairs of different Android screenshots looked at, of the same step in two runs, differed only in the status bar); Android also gets `hide_error_dialogs` 1, so a "System UI isn't responding" or "keeps stopping" dialog does not cover the app, and the system photo picker's apps get English as their own language (6.3, `upload`). `stop` puts back the status bar (its notification icons too) and each Android setting it changed (`sysui_demo_allowed`, `hide_error_dialogs`, the picker apps' languages) to its earlier value. Every flow starts with `launchApp` with `clearState` and `permissions: { all: allow }`, so the app gets every permission it asks for up front (Maestro's own default, written out). As built 2026-12-10: a flow's `permissions:` (6.2) go over `all: allow` in that one `launchApp`, so every launch sets every permission and none is left from the flow before. On iOS `location` goes through `xcrun simctl privacy`, which takes `always`, `inuse`, `never` and `unset`, and Maestro 2.13 throws on `deny` (`LocalSimulatorUtils.kt`): `allow` is sent as `always`, `deny` as `never`; the other names go to `applesimutils`, and `notifications` is in neither list, so iOS ignores it. On Android `photos` is Maestro's `medialibrary`, and `deny` and `unset` are both `pm revoke`. The replay file's `launchApp` for each flow has the same map. The web provider passes `permissions: [...]` to the flow's new browser context for each `allow` it can map (`camera`, `microphone`, `location` as `geolocation`, `notifications`); `deny` and `unset` are a new context's default (nothing granted); `contacts`, `photos` and `calendar` are skipped with one log line. The replay script relaunches each flow with what its run granted. The run log names a flow's permissions once, at its start. As built 2026-12-12: a flow's `fontScale` (6.2) is set before its `launchApp`, with the value from before kept in `saved` and in the device's file under `<store>/devices/` as the other prep values, so `stop`, or the next session after a cut run, puts it back (iOS: the category `simctl ui … content_size` printed, `large` when it printed `unknown`; a simulator that answers `unsupported` fails the flow's start. Android: `settings put system font_scale <was>`, or `settings delete` when it was not set). A flow without one after a flow with one gets the device's own size back before its launch. Seen on the API 36 emulator on 2026-12-10: after a revoke the app's ask shows the system's question, whose refuse button is `com.android.permissioncontroller:id/permission_deny_button` the first time and `permission_deny_and_dont_ask_again_button` the second (runs `9p1x`, `d3rz`); the sample's `photo-denied` flow is iOS only, since Android 13 and later and the web give the photo picker without a permission. On iOS `clearState` leaves the app's keychain items, so an app that keeps its session in the keychain can start a flow signed in; with `resetKeychain: true` on the target, each flow first runs `xcrun simctl keychain <udid> reset`. That wipes every keychain item on the simulator, not only the app's: the session's first lines say so, the replay file says so with the command, and the simulator should be one kept for test runs.
- As built (deep-link guard): a target option `deepLinkGuard: true` (off when left out). After the capture of a step whose `open:` has a parameter (a path segment or query value that is a number or a UUID; a plain query value such as `?next=%2Fhome` or `?tab=new` is not one, since a page that ignores it or falls back to a default looks the same), when the step has no `do:` (the reopen would lose what the actions left on the page, and the capture is not the page the probe opens) and its capture is `ok` (a `loading` or `error` page is not turned into `not-found`), once per run per target and route (the path with its ids as `:n` or `:uuid`, the query by its keys), the runner opens the same path with a value that cannot exist (`999999999`, the zero UUID) through the same session, waits for a still screen, takes a screenshot, and opens the real path again. When the two screenshots have no pixel region (the screen diff's rule, 6.6, with the step's masks), the real capture's status becomes `not-found` (6.5) and the run log names the route. On iOS and Android it goes through the target's `scheme` deep link, as any `open:`, and a target without one skips it with a log line. When the real page cannot be opened again the step fails, since the flow would go on from another screen. The guard's own screenshot is not stored, and the replay file does not repeat it.
  - Again after a reset: the prep also runs after every relaunch (each flow's `launchApp` with `clearState`), skipped when the last prep ran in the same second. A build named by `build:` is installed when the session starts, before its first prep, and nothing else launches with `clearState`, so those are all the calls that may undo it. A prep run again changes the settings again but keeps the values from before the first one, which `stop` puts back. On iOS, before each screenshot, the provider reads the override itself (`xcrun simctl status_bar <udid> list`, looking for 9:41), not the element tree: the tree reads the live clock (6.6). When the override is gone, the prep runs again, and the run log says so once per session. `stop` first closes the prep: it waits for a prep still under way (Ctrl-C during a relaunch) and no prep starts after, so none sets the values again after the restore.
- As built (landmarks from the accepted capture): when a person accepts a capture in the viewer, the viewer picks 2 to 5 landmarks from its element tree and keeps them on the `accepted` row (a JSON list, column `landmarks`; a store from before gets the column on open, and its rows have none). It picks ids first, then short texts, each from the top of the screen down: an id with any digit or a `:` or `/` (a record, or the system's) is left out, and so is a text with a digit, a word for a day, a month or a moment in English or Spanish (`today`, `ago`, `hoy`, `ayer`, `hace`, `miércoles`, `dic`…), a text over 40 characters, a field's text, anything inside the step's masks and, on a phone, the status bar and keyboard. Only what is the screen's own is kept: nothing inside an element one of the target's `statuses:` selectors matches (an empty-state message, an offline banner), only what every other `ok` capture of that screen and profile in the accepted run also shows, and nothing found in the latest `ok` capture of half or more of the target's other screens on that profile (the app's frame: a toolbar, a native screen container such as `RNSScreen`, ids or texts alike). With fewer than 2 left it keeps none. A seeded name or record title with no digit and no date word ("The kitchen window does not close") still passes these filters; the check against the run's other visits catches it only when they show another one. A run's arrival check uses the step's own `landmarks:` when it lists any, else those of the screen's latest accepted row on the session's profile, else none; the run log says once per screen when they come from an accepted capture, and a miss names that capture's run. An agent cannot change them: only a person's accept writes them, and a row accepted before this has none until the screen is accepted again; accepting the same capture again gives that row its landmarks in place. The screen page shows the landmarks in use on the shown profile and where they come from: the first flow that lists some for the screen, with how many other flows list some ("Listed in flow X (and N other flows)"), and, for the steps that list none, those of the capture accepted in run N, or none.

### 6.5 Storage

Like git: content is stored once, by hash; history is snapshots; meaning (renames, merges) is computed when viewing.

```
<store>/
  store.sqlite
  objects/ab/cdef…         # screenshots (WebP) and element trees (JSON), by SHA-256
```

A capture belongs to a screen **and** a device profile (platform plus screen size, for example `ios-iphone-15`, `android-pixel-7`, `web-390` for the app's web build, `web-1440` for a back office). Accepted captures, diffs and history are per screen and profile, and the map shows one profile at a time with a switch.

Each capture has a **status**: `ok`, `empty-state`, `loading`, `error`, `auth-wall`, `not-found`. A `loading` or `error` capture is never used as a baseline and is not diffed as a design change. It is reported as what it is. *(Idea from screenmap.)* As built: a `not-found` capture is treated the same way: it likely shows a "does not exist" page, so it is never a baseline either.

As built: a target can list what marks each status, `statuses: { loading: [selector, …], error: […], auth-wall: […], empty-state: […] }` (off when left out; an environment can override it like any target key). After the still-screen wait (6.4) the runner checks them on the element tree in a fixed order, `error`, `loading`, `auth-wall`, `empty-state`, whatever the config's order (a list loading over its empty message is `loading`, which is never a baseline, not `empty-state`); the first with an element on the screen wins, and none means `ok`. `not-found` comes only from the deep-link guard (6.4). The store keeps it in `steps.status` (NULL is `ok`; a store from before gets the column on open, and its rows read `ok`). A step does not fail for a status unless it says `expect: [{ status: ok }]` (any status can be expected): then a capture that shows another fails it, naming the element that matched. Statuses are separate from the step's result: a failed step's capture is still never a baseline (6.9). A `loading`, `error` or `not-found` capture is left out of every comparison: the viewer compares the captures before and after it, never compares the newest one with the accepted capture when it is one, and refuses to accept it; `trazo history` and `trazo why` skip it as a baseline and say what it shows; `trazo diff` reports a changed pair with one as `status` (what each side shows) instead of `changed`, and names a non-`ok` status on every capture. `trazo screens` lists elements from the latest capture that can be a baseline. The viewer shows the status as a badge on the map's screens and on the run page's steps.

Tables (minimum): `runs` (id, started, finished, machine, result), `run_commits` (run, repo, commit, branch, dirty), `flow_runs` (run, flow, flow file hash, result), `steps` (flow run, index, target, screen, image hash, tree hash, url or route, result, duration, error), `screens` (target, name, first seen run, last seen run), `accepted` (screen, image hash, tree hash, accepted by, at, note), `labels` (screen, run pair, verdict intended or bug, reason, by agent or person).

As built (`packages/store`, `node:sqlite` in WAL mode; the tables are in `src/schema.sql`):
- `runs` also has the platform, and the pid of the process that runs it (6.4, interrupted runs). Its `result` is `ok`, `failed` or `interrupted`, and empty while the run goes on; readers (`trazo runs`, `trazo diff`, the viewer) turn an empty result into `running` while that process lives and `interrupted` otherwise. `flow_runs.result` takes the same values. `run_commits` names its commit column `commit_id`.
- `steps` also has the flow whose file holds the step (it differs from the flow run's flow with `from:` and `use:`), the platform (`ios`, `android`, `web` or `backend`) and the profile. Its result is `ok`, `failed` or `not-run`. `screen` is empty for a step that names none: an `only:` step or a backend step still keeps its capture, but is no screen.
- `screens` is per target, name and profile, and is written only for steps that ran, passed and name a screen. A site step without `screen:` gets its default name from the URL first.
- `accepted` and `labels` exist and stay empty until blocks 3 and 4.
- Objects are `objects/ab/<rest of the SHA-256>.<ext>`, `webp` for screenshots and `json` for element trees, written once. As built 2026-12-14: a screenshot is named by the SHA-256 of the PNG the device gave and kept as lossless WebP, the same pixels in about a quarter of the bytes (the sample's 1,287 images: 94.7 MB to 22.4 MB). A PNG that WebP would change (a color profile, 16 bits per channel) or cannot hold (a side over 16383 px, a very tall viewport) stays a PNG; a published `model.json` lists the PNGs (`png`), so the page asks for `objects/<hash>.png`. The diffs' highlight images are kept the same way. A store from before has PNGs under the same names, which every command still reads; `node packages/store/scripts/png-to-webp.ts <store folder>`, in a checkout of this repository, converts them. Each run also has a folder `runs/<run id>/` with `run.log`, the servers' logs and the replay files.

**A store per environment:** with environments, each one's store is `<store>/<env>` (its own `store.sqlite`, objects and run folders), so a capture of a shared server never lands next to a local one and a local baseline is never compared with it. Every command that reads the store takes `--env`, the default one when left out. A store made before the config had environments stays at `<store>` and no command reads it; while the default environment has no store of its own yet, every command says so on stderr and names the files to move into `<store>/<default>`. Trazo never moves them itself.

The store lives on the machine that runs the flows. `publish` writes a read-only copy of the viewer (the model and the images it names) to a folder. **Not built in v1:** uploading that folder to the product's site; where it is hosted is the project's call.

### 6.6 Diff: one screen

Between two captures of the same screen:
- **Pixels:** images normalized with `sharp`, then `pixelmatch` 8 (per-pixel color distance with a tolerance, ignoring anti-aliasing, masks through `ignoreMask`). The library groups the changed pixels into rectangles. The output is a list of changed rectangles plus a highlight image. Different image sizes are reported as "size changed", and the images are compared top-aligned.
- **Moved vs changed:** changed pixels are grouped into regions. For each region, the old content is searched for nearby in the new image. A good match away from the old spot makes it **moved**, with its shift (dx, dy), drawn as an arrow from the old position. Otherwise it is **changed**, drawn as a box. Starting values, taken from screenmap and to be tuned on the sample: pixel threshold 0.12, ignore regions under 60 px, search ±90 px, match score ≥ 0.88, beats staying in place by ≥ 0.12, shift ≥ 4 px; skip the search when more than 50% of the screen changed. The JSON for agents lists `moved` and `changed` regions separately. *(Algorithm idea from screenmap, which uses OpenCV for the search; the dependency choice is the builder's.)*
- **Text and elements:** a diff of the two element trees, written as sentences: text changed ("Continue" → "Next"), element added, removed or moved, an element with the same id that changed role (`button "Send" became text (review-send)`; `group` and `text` count as the same, since the iOS tree gives an id either one from run to run), and color changed where the tree reports it.
- **The phone's status bar:** on iOS and Android, the status bar's nodes (Android's `com.android.systemui:` ids; on iOS, a clock, signal, cellular, battery or Wi-Fi text in the top 8 % of the screen) are left out of the tree diff and masked in the pixel diff, because the tree reads the live clock while the screenshot is frozen. The row that holds them is masked whole when it spans the screen inside that band and holds nothing else: the iOS simulator draws the Dynamic Island between the items in some screenshots and not in others. On iOS, Live Text's layer over an image (VisionKit: the text it read, its button, a note that a subject can be lifted; nodes with `com.apple.visionkit.` ids, and the lowest node that holds them all when it holds no other id) is left out of the tree diff: iOS lays it over an image when its analysis ends, in some captures and not in others. On web and sites nothing is left out: a header clock or a "Battery" link is the product's.
- In the viewer: side by side, swipe, fade and highlight.

### 6.7 Diff: one flow

Between two runs of a flow:
- Line up the two screen sequences by name (longest common subsequence), as a text diff does.
- In each gap, the removed screens and the added screens are compared by their text:
  - one removed + one added, mostly the same text → **renamed**;
  - several removed whose distinctive text mostly reappears in one added screen → **possible merge** (for example 13 onboarding screens becoming 10), shown as a guess, not a fact. The same in reverse is a **possible split**. No existing tool does this; it is the library's own;
  - otherwise → removed and added.
  The threshold is a setting (starting value 50%, as git's rename detection does).
- A `replaces:` hint always wins over the guess.
- Nothing about renames or merges is stored. It is computed when viewing, so a better guess later improves all of history.

### 6.8 Accepting changes

- Each screen has an accepted capture. New captures are compared against it, and against the previous run.
  - As built: until a screen has an accepted capture, the viewer lists each change between consecutive runs. Once it has one, the changes after it are not listed one by one; when the newest capture has a pixel region against the accepted one, the review list shows one change, "Differs from what was accepted in run N", from the accepted run to the newest. A change after the acceptance that someone labeled stays listed. The newest capture is the same visit of the same flow as the accepted one, else the newest run's first visit, and `trazo why` uses the same rule ("differs" or "matches the baseline").
- Agents can label a change ("intended" or "bug", with a reason). Only a person can accept, and only from the viewer running locally (`serve`). The CLI has no accept command, and the agent guide says agents must not accept.

### 6.9 Viewer

One static web app per product, built from the store. It is read-only when hosted and read-write when run locally with `serve` (accept and label).

- **Look:** built with HeroUI v3 components (buttons, selects, tabs, tables, chips, tooltips, modals) and its light and dark themes. React Flow draws the map canvas inside it.
- **Map, flows first:** the map opens on a flow. The picked flow is one numbered strip of screen thumbnails, in the order it visits them, across systems (the app, each site, and the backend steps as small markers). Picking a category shows one strip per flow in it. Strips run left to right or top to bottom (a switch; the choice is remembered). Each screen shows its system and device as an icon, not as a band or a text label. React Flow gives pan and zoom (wheel, drag, pinch); lower-resolution thumbnails are used when zoomed out. The profile switch shows the app as it ran on iOS, Android or web.
- **Whole map:** one button shows every screen of every target in one ELK layered layout, in the order the flows visit them. Edges are the transitions the flows took; clicking one lists the flows that use it. Picking a flow there highlights its screens and zooms to them.
- **Flows:** the side list groups flows by category (their folder) and shows each flow's title only; the short name is in a tooltip and in the commands.
- **Less on screen:** titles, not short names; systems and devices as icons; one line of context under a title; one main action per panel; keyboard shortcuts only in the help. "Next change" steps through the changed screens.
- **Time slider:** moves the whole map to any run. Each screen shows the latest capture at or before that run, plus how old it is ("captured 3 runs ago", counting the runs of the capture's platform). Screens that did not exist then are hidden. Diff colors: new green, gone red, changed yellow, merged with a bracket.
- **Screen page:** history of captures, the four diff modes, the text diff, labels, and the commits between any two captures.
- **Run page:** each step in order, with screenshot, result, error and timing.
- **Flip in place:** on the map, a changed screen can flip between before and after. *(Idea from screenmap.)*
- **Coverage:** when a provider or reader can list the app's routes (for example the files of an Expo Router `app/` folder), routes that no flow reaches are drawn as grey placeholders, so the gaps are visible. *(Idea from screenmap, which draws code edges next to flow edges.)*
  - As built: an app target can say where its routes are listed, `screens: { expoRouter: <folder> }` (relative to the config; off when left out; other readers can come later). The model build reads the route files: groups such as `(tabs)` dropped, `index` dropped, `[id]` kept as a parameter (one segment; `[...rest]` one or more), a platform suffix dropped (`home.web.tsx` and `home.ios.tsx` are `/home`), `_layout`, `+` files (`+not-found`, `+html`) and API routes (`hello+api.ts`) skipped. A route counts as reached on a profile from the first run where a passed step of that target matched it: by its recorded URL (the path under the target's `web`, query left out; on web the runner reads the address again after the still-screen wait through the session's optional `url()`, so a navigation a tap started has landed, while a site's screen name still comes from the URL the step returned), or by its screen, when a flow step names that screen with the optional `route:` key (an app step with `screen:`; phones record no URL). The whole-map view draws every route not reached at or before the shown run, on the shown profile, as a gray placeholder with its route, in rows under the map, and lists them under "Whole map" as "Not visited"; a click there zooms to the placeholder. The model carries the routes and, per route, the first run and screen that reached it on each profile (`coverage`), no folder path.
- **Shot mode:** the viewer can render one view headless to a PNG, for reports and pull-request comments. *(Idea from screenmap.)*
  - As built: `trazo shot <view> --out <file.png> [--width 1280]` serves the viewer read-only (the published look, no Accept or Label; every POST answered 403) on a free port of `127.0.0.1`, opens the view in headless Chromium (through `@trazo/provider-playwright/shot`, so only the web provider's package calls Playwright), waits until the page marks `<html data-ready>` (set once nothing on the page is `data-busy`, such as the map while it lays out and until its fit has moved the view onto the nodes, and every image in sight has loaded), saves a PNG of the window (the width given, 800 px high), and stops the browser and the server. Nothing is uploaded. `<view>` is what the viewer's address shows after `#`; for pictures it also takes `map?whole` (with `&all`, fitted to every screen instead of its first change, and no minimap), `map?flow=<flow>` and `screen?screen=<target/screen>`.

As built (`packages/viewer`; how to use it is in `docs/viewer.md`): the app is a set of views over one JSON model that `serve` builds on start and `publish` writes next to the app. A run is one platform's run, and a site's screens are compared only within runs of the same app profile. Pixel and tree diffs and highlight images are cached in the store's objects; renames, merges and splits are worked out on every build. The model also keeps, per repo, the commits between the commits the runs recorded (`git log` at build time), so a published model shows them. Accept writes an `accepted` row for the later run's capture (for a possible split, each new screen's, in one transaction, so a split is never half accepted; a gone screen is labeled instead) and can be undone, which removes those rows, also in one transaction. A person's acceptance or label takes a change off the review list; an agent's label does not. `publish --out <dir>` writes a folder (the app, `model.json`, thumbnails, the full screenshots and highlight images, nothing else from the store) and does not upload, unlike what 6.5 and 6.10 say. The published model drops the query string and fragment from URLs and keeps only the first line of a step error, cut to 160 characters. With `redact:` rules (6.1), the screenshots of the screens they name are painted over before they are written, under new names, and the matches in the model's strings tied to those screens become `█` (`packages/viewer/src/server/redact.ts`; how it places the boxes is in `docs/viewer.md`). With a cut (`publishSince` or `--since`, 6.1), the model is built from the runs at or after it only, and labels and acceptances that name an older run are dropped. The export's `index.html` carries link preview tags (`og:`, `twitter:`) and, with `publishUrl` (6.1), a picture of its map taken from the written folder. Left out: uploading, and the element tree on the screen page (coverage placeholders and shot mode came later, above).

### 6.10 Agent interface

All commands print JSON with `--json` and use exit codes that mean something (0 ok, 1 flow failed, 2 invalid input). `run` and every command that reads the store take `--env <name>` (6.1; the default environment when left out); `validate` checks every environment at once and takes none. A flow that does not list the environment is invalid input (exit 2). The agent guide says agents never pass a protected environment.

| Command | For |
|---|---|
| `validate [files]` | schema and reference errors, with file and line |
| `screens [--target]` | every known screen with its elements (text, ids) from the accepted capture, so an agent writes selectors that exist |
| `run <flow…> [--from N --to N]` | run, then print the result and paths to captures |
| `diff <runA> <runB> [--screen S]` | text diffs, changed rectangles, flow alignment, image paths |
| `history <screen>` | captures over time |
| `why <screen>` | the last run where it matched the accepted capture, and the commits in each repo between then and now |
| `label <screen> intended\|bug --reason` | agent or person verdict |
| `serve` / `publish` | local viewer / a read-only copy of it in a folder |
| `shot <view> --out <file.png>` | a PNG of one view of the viewer, made locally |

The repo ships a guide for agents (how to write a flow, run it, read a diff, label, never accept), with the sample project as its worked example.

As built (`packages/cli`): `runs`, `screens`, `diff`, `history`, `why` and `label`, with the usage in `docs/agents.md`. Exit 1 also means a `bug` label on the latest run (`history`, `why`) or on the run pair (`diff`). `trazo accept` answers that only a person accepts. `run` also takes `--flows <dir>` (another flows folder) and `--viewport WxH` (the app's web build at another size, profile `web-<W>`). In a diff, an element whose rectangle lies inside a mask gives no sentence, like its pixels. Elements that moved by the same amount as a neighbor among the elements that moved read as one "N elements shifted … together" (neighbors among the moved ones, because a dialog's elements read interleaved with the page under it). Tree units map to screenshot pixels by the screen's width: a web tree's root is the viewport, and for older web trees whose root is a centered column, the width that gives a whole device scale.

### 6.11 Later (not v1)

- `run --changed` (approach from screenmap's "suspects": walk each screen file's imports a few levels deep, intersect with the changed files, skip files reached by more than 8 screens and report them as "broad", and record why each flow was picked): from the commits since the last run, find the screens whose source files changed, and run the flows that pass through them.
- Running on other machines.

## 7. Repo layout

```
packages/
  format/      schema, parser, validate
  provider-api/         the Provider and Session interfaces, ElementNode, the conformance suite
  provider-maestro/     iOS and Android through `maestro mcp`
  provider-playwright/  web: the app's web build and sites
  runner/      sessions, value passing, capture, commits
  store/       sqlite + objects
  diff/        pixels, element trees, flow alignment
  viewer/      map, layout, time slider, screen and run pages
  cli/
examples/
  requests/              shaped like a real product that uses Trazo (full catalog: sample.md)
    flows.config.yaml    targets: mobile (app), backoffice (site), partner (site), api (backend)
    mobile/              Expo app with a web build, 30 screens, React Native core components only; reads SAMPLE_VERSION 1–8
    backoffice/          staff site, 8 screens, plain server-rendered HTML
    partner/             partner-office site, 4 screens, plain server-rendered HTML
    api/                 the API with test hooks (reset, seed, test clock, network drop); serves both sites;
                         answers 400 to details under 20 characters or answers that do not match the questions, 409 to a second seed without a reset
    flows/               the 12 flows in category folders (registration/, requests/, ...), including the cross-system case-happy-path
docs/
  agents.md    guide for agents
```

The sample is Trazo's demo and must show every feature of the library. Its screens, states, flows and the 8 versions that create a realistic history are in `sample.md`. `SAMPLE_VERSION` lets one script produce all 8 runs on every platform. The domain mirrors the real need without naming any product.

Tooling: Bun workspaces as the package manager, `bun fmt` for format and Biome for lint, Conventional Commits, design documents in `docs/design/`. The library itself runs on Node (26 or newer) because Playwright supports Node; tests use `node --test` where a defect would be silent.

## 7.1 What we took from screenmap, and what we did not (2026-12-07)

screenmap (github.com/aleqsio/screenmap, MIT) maps Expo / React Native apps and reviews pull requests with before/after screenshots. It was studied for ideas only, read from its source, without running anything. Taken: device prep, arrival landmarks, the deep-link guard, capture status, moved-vs-changed regions, flip in place, coverage placeholders, shot mode, and the "suspects" approach for `--changed`. Not copied:
- calling a screen "modified" from static analysis alone (Trazo has real pixel and tree diffs; static analysis only picks which flows to run);
- tapping by screen coordinates plus OCR, and flows per platform (this breaks the shared format; coordinates only behind `only:`);
- an agent that can dismiss changes on its own (only a person accepts, 6.8);
- a full zip per run with meaning packed into file names (Trazo stores by hash and computes renames; a zip is fine as an export);
- no masks, and analytics inside the viewer (back-office screens hold private data; the viewer sends nothing anywhere).
