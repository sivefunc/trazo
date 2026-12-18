# Your first Trazo flow

Use a development build with synthetic data. Trazo records the screen and its elements after
each captured step. A flow can also change records on your backend.

[Run on the web](#run-on-the-web) · [Run on a phone](#run-on-a-phone) · [Connect a back office](#connect-a-back-office) · [Compare runs](#compare-runs)

## Run on the web

On macOS, use Node 26+ or Bun 1.4+. Run one pair of commands in your project.

|     | Install                          | Initialize        |
| --- | -------------------------------- | ----------------- |
| Bun | `bun add -d @sivefunc/trazo`     | `bunx trazo init` |
| npm | `npm install -D @sivefunc/trazo` | `npx trazo init`  |

The commands below use `bunx`. With npm, substitute `npx`.

1. Follow the Chromium install command printed by `init` if needed. You can skip the phone
   checks for a web run.
2. Start your app. In `flows.config.yaml`, set `targets.mobile.web` to the URL it serves.
   The default is `http://localhost:8081`.
3. Open `flows/first-screen.flow.yaml`. Add a landmark that identifies your opening screen.
   For an app with a Welcome heading and a sign-in button, the file could read as follows.

```yaml
name: first-screen
title: Open the app
steps:
  - on: mobile
    screen: first-screen
    landmarks: ['Welcome', { id: sign-in }]
```

Use text or a test ID that exists in your app. The screen name is your label for the map.
A landmark tells Trazo how to recognize that screen.

```bash
bunx trazo validate
bunx trazo run first-screen --platform web
bunx trazo serve
```

Open [the viewer](http://127.0.0.1:4300) and select the flow. Trazo keeps the run in
`.trazo/` on your machine. Commit the config and flows, and keep the store out of Git.

## Run on a phone

Install Maestro 2.13 or newer in the 2.x series with Java 17+. Check the app identifiers
and deep-link scheme in `flows.config.yaml`. Install the app on the device or set
`targets.mobile.build.ios` to a simulator `.app` or `targets.mobile.build.android` to an `.apk`.

Choose one platform and boot one device. Use its identifier in place of the placeholder.

| Platform | Tooling                        | Find the identifier                |
| -------- | ------------------------------ | ---------------------------------- |
| iOS      | Xcode and an iOS simulator     | `xcrun simctl list devices booted` |
| Android  | Android Studio and an emulator | `adb devices`                      |

```bash
bunx trazo run first-screen --platform ios --device <udid>
bunx trazo run first-screen --platform android --device <serial>
```

A flow that also visits a site needs Chromium even when the app runs on a phone.

### The helper inside a React Native app

On a phone Trazo drives a React Native app faster through a helper inside the app's test build
(`drive: agent`, the default), with the same screenshots as Maestro alone. It comes with the package:

```ts
// src/trazo-helper.native.ts (and an empty src/trazo-helper.ts for the web)
import { startTrazoAgent } from '@sivefunc/trazo/agent'
if (process.env.EXPO_PUBLIC_TRAZO_HELPER === '1') startTrazoAgent({ url: 'http://127.0.0.1:8735' })
```

```ts
// index.ts, the app's "main": the helper first, before React Native loads, then the app's own entry
import './src/trazo-helper'
import 'expo-router/entry'
```

Build the test app with `EXPO_PUBLIC_TRAZO_HELPER=1`. To keep the helper out of every other build, resolve it to
an empty module in `metro.config.js`:

```js
const resolve = config.resolver.resolveRequest
config.resolver.resolveRequest = (context, name, platform) =>
  name === '@sivefunc/trazo/agent' && process.env.EXPO_PUBLIC_TRAZO_HELPER !== '1'
    ? { type: 'empty' }
    : (resolve ?? context.resolveRequest)(context, name, platform)
```

A build without the helper still runs: the first flow waits 20 s for it, then Maestro drives, and the run log says
so. `TRAZO_DRIVE=maestro` turns the helper off for one run. The web needs no helper: Playwright already drives
the page from inside. The [sample app](https://github.com/sivefunc/trazo/tree/main/examples/requests/mobile) is
set up this way.

## Connect a back office

In the [Requests sample](https://github.com/sivefunc/trazo/tree/main/examples/requests),
`mobile` is an app, `backoffice` is a site, and `api` is a backend. The YAML flow is the
intermediate representation (IR). Trazo validates it and selects a provider for each target.
The native app runs through Maestro. The web build and the staff site run through Playwright.
The backend can make HTTP calls or run commands, for example to advance a test clock.

Here are three excerpts from the [complete flow](https://github.com/sivefunc/trazo/blob/main/examples/requests/flows/cases/case-happy-path.flow.yaml).
The full file includes setup, staff sign-in, and the questions staff send.

```yaml
# On the review screen, send the request and save its number.
- on: mobile
  screen: sent
  do:
    - tap: { id: review-send }
  save:
    requestId: { textOf: { id: sent-id } }

# After staff sign in, open that request in the back office.
- on: backoffice
  screen: requests/:id
  open: '/requests/${requestId}'
  do:
    - click: { id: bo-assign }

# After staff ask for details, check that exact row in the app.
- on: mobile
  screen: my-requests
  do:
    - tap: { id: sent-my-requests }
  expect:
    - text: { of: { id: 'request-status-${requestId}' }, equals: Needs info }
```

The same pattern works for a refund in a CRM. Save the order ID at checkout, issue a refund
in the staff site, then check the matching order in the app. A successful refund in the CRM
can still leave a stale balance on the phone.

## Compare runs

Change something visible, rerun the flow on the same platform, and reload the viewer.
Select the two runs and choose **Next change**. For a terminal report, use the run IDs
printed by the first command.

```bash
bunx trazo runs --platform web --limit 2
bunx trazo diff <older-run> <newer-run> --json
```

The [viewer guide](viewer.md) covers reviewing, accepting, and exporting a map.
The [agent guide](agents.md) covers selectors, flow syntax, JSON results, and labeling.
An agent can suggest a label. Only a person can accept a baseline in the local viewer.

## Runtime dependencies

The CLI installs these packages with Trazo. You only need the external tools for the
platforms you run.

| Task                                        | Packages                                  |
| ------------------------------------------- | ----------------------------------------- |
| Parse and validate flows                    | `yaml`, `ajv`                             |
| Drive browsers and communicate with Maestro | `playwright`, `@modelcontextprotocol/sdk` |
| Resize screenshots and compare pixels       | `sharp`, `pixelmatch`                     |

The viewer ships prebuilt. Its [dependencies](https://github.com/sivefunc/trazo/blob/main/packages/viewer/package.json)
include React Flow for the map and ELK for layout.
