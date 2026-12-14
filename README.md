# Trazo

End-to-end tests in one YAML format for iOS, Android and the web. One flow can cross an app, web
sites and a backend. Trazo runs the phones with [Maestro](https://maestro.dev) and the web with
[Playwright](https://playwright.dev), keeps the screenshots of every run, draws them as a map and
shows what changed between two runs.

![The map of an app's screens, with one screen marked as changed](docs/images/map.png)

```yaml
name: send-request
title: Person sends a request and staff see it
steps:
  - on: mobile # the app: iOS, Android or its web build
    screen: sent
    do:
      - type: { into: { id: details }, text: The kitchen window does not close }
      - tap: { id: send }
    landmarks: ['Request sent']
    save:
      requestId: { textOf: { id: request-number } }

  - on: backoffice # a web site
    open: /requests/${requestId}
    screen: requests/:id
    landmarks: ['The kitchen window does not close']
```

## Start

```bash
bun add -d @sivefunc/trazo      # or npm install -D @sivefunc/trazo
bunx trazo init                 # or npx trazo init
```

`init` writes `flows.config.yaml` and a first flow, and says what this computer still lacks. Then
start your app and run the flow:

```bash
bunx trazo run first-screen --platform web
bunx trazo run first-screen --platform ios --device <simulator udid>
bunx trazo run first-screen --platform android --device <emulator serial>
bunx trazo serve      # the map, on http://127.0.0.1:4300
```

On a phone the app must be installed, or named in the config's `build:` so that Trazo installs it.

You need:

- macOS. Linux and Windows have not been tried.
- Node 26 or newer, or Bun 1.4 or newer.
- For the web: Playwright's Chromium (`init` prints the command).
- For phones: Maestro 2.13 or newer (below 3), with Xcode for iOS and Android Studio for Android.

## More

- [`docs/agents.md`](docs/agents.md): writing, running and reading flows. Written for a coding
  agent, and the full guide for a person too.
- [`docs/viewer.md`](docs/viewer.md): the map, and `trazo publish` for a read-only folder.
- [`docs/design/design.md`](docs/design/design.md): why it works as it does.

Trazo is new (0.x): the format can still change between versions.

## The sample: `examples/requests/`

People ask for help with a problem, staff review the request, a partner office meets the person,
and the case is closed. All data is made up. The full catalog (screens, states, flows) is
[`docs/design/sample.md`](docs/design/sample.md).

| Folder        | What it is                                                                  |
| ------------- | --------------------------------------------------------------------------- |
| `api/`        | JSON API with test hooks (reset, seed, test clock, network down), Node only |
| `backoffice/` | Staff site, server-rendered HTML under `/backoffice`                        |
| `partner/`    | Partner office site, server-rendered HTML under `/partner`                  |
| `mobile/`     | Expo app (iOS, Android, web build), React Native core components only       |

### Run it

```bash
bun install
bun run api                                  # API and both sites on http://127.0.0.1:4010
cd examples/requests/mobile && bunx expo start
```

Logins: back office `staff` / PIN `2468`, partner site `north` / PIN `1357`. After
`POST /api/test/seed {"preset":"ana"}`, the app's person is `Ana` / PIN `1234`.

The API listens on `127.0.0.1` only, because its test hooks reset and seed the data. The Android
emulator reaches it at `http://10.0.2.2:4010`, the host's loopback; the app picks it on its own.
`EXPO_PUBLIC_API_URL` overrides the address, and `API_HOST=0.0.0.0` makes the API listen on every
interface (for a real phone on the same network).

## Working on Trazo

Bun manages the workspaces, and Node runs the `.ts` files directly:

```bash
bun install
alias trazo='node packages/cli/src/main.ts'
C='--config examples/requests/flows.config.yaml'
trazo validate $C                                       # check every flow of the sample
trazo run login --platform web $C                       # run one
(cd packages/cli && bun run build)                      # the package that is published, in dist/
```

To run the sample on a phone, build its app once (several minutes), boot one simulator or emulator
and name it:

```bash
(cd examples/requests/mobile && bun run build:ios)      # or build:android, with ANDROID_HOME set
trazo run stay-signed-in --platform ios --device <simulator udid> $C
trazo run stay-signed-in --platform android --device emulator-5554 --speed fast $C
```

The rules for a change are in [`AGENTS.md`](AGENTS.md).

## License

[MIT](LICENSE)
