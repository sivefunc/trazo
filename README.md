# Trazo

One YAML flow format for end-to-end tests, compiled to Maestro (iOS, Android) and Playwright
(web). One flow can cross an app, web sites and a backend. Trazo keeps every run's screens, draws
them as a map and shows what changed between runs.

Status: early. The design is in [`docs/design/design.md`](docs/design/design.md).
The library itself does not exist yet; this repository holds the sample product it is shown on.

The viewer (`trazo serve` locally, `trazo publish` for a read-only folder) is described in
[`docs/viewer.md`](docs/viewer.md).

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

The Android emulator reaches the API at `http://10.0.2.2:4010`; the app picks it on its own.
`EXPO_PUBLIC_API_URL` overrides the address.

Requirements: Node 26 or newer (it runs the `.ts` files directly), Bun 1.4 or newer.
