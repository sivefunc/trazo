# Trazo

One YAML flow format for end-to-end tests, compiled to Maestro (iOS, Android) and Playwright
(web). One flow can cross an app, web sites and a backend. Trazo keeps every run's screens, draws
them as a map and shows what changed between runs.

Status: v1. It runs on the sample product in this repository and, since December 2026, on a real
product: its app on iOS, Android and the web, and its back office. The design, with notes on what
was built and what was left out, is in
[`docs/design/design.md`](docs/design/design.md).

What is built, in `packages/`: the flow format and its checks, the Maestro and Playwright
providers, the runner, the store, the screen and flow diffs, the `trazo` command and the viewer.

```bash
bun install
alias trazo='node packages/cli/src/main.ts'
C='--config examples/requests/flows.config.yaml'
trazo validate $C                                       # check every flow
trazo run login --platform web $C                       # run flows (iOS and Android need --device)
trazo runs --limit 2 $C                                 # the latest runs
trazo diff <runA> <runB> $C                             # what changed between two runs
trazo serve $C                                          # the viewer, on 127.0.0.1
```

To run the sample's flows on a phone, build its app once, boot one simulator or emulator and name
it. Each build takes several minutes:

```bash
(cd examples/requests/mobile && bun run build:ios)        # or build:android, with ANDROID_HOME set
trazo run stay-signed-in --platform ios --device <simulator udid> $C
trazo run stay-signed-in --platform android --device emulator-5554 --speed fast $C
```

How an agent writes, runs and reads flows: [`docs/agents.md`](docs/agents.md). The viewer
(`trazo serve` locally, `trazo publish` for a read-only folder): [`docs/viewer.md`](docs/viewer.md).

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

Requirements: Node 26 or newer (it runs the `.ts` files directly), Bun 1.4 or newer.
