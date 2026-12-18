![Trazo — One flow for iOS, Android, and web](docs/images/banner.png)

# Trazo

Write an end-to-end test in YAML that crosses a mobile app, a website, and an API.
Trazo runs it locally and connects screenshots into a map you can compare across runs.

[Website](https://trazo.joan.engineer/) · [Get started](docs/getting-started.md) · [Agent guide](docs/agents.md) · [Viewer](docs/viewer.md) · [Sample](examples/requests/flows/cases/case-happy-path.flow.yaml) · [MIT](LICENSE)

## Test the handoff

The app sends request **#1001**. Staff ask for details in the back office. The test returns
to the app and checks that **the same request** now says **Needs info**.

![The app saves request 1001, the browser opens /requests/1001, and the app checks its status](docs/images/flow.png)

The [flow](examples/requests/flows/cases/case-happy-path.flow.yaml) saves the number with
`save` and reuses `${requestId}` in both the URL and the final check. YAML is the
[intermediate representation](docs/design/design.md#62-flow-format-the-ir) shared by the providers.

## First run

```bash
bun add -d @sivefunc/trazo    # or npm install -D @sivefunc/trazo
bunx trazo init               # or npx trazo init
```

Set `web` in `flows.config.yaml` to your running app’s URL. Install Chromium if prompted.

```bash
bunx trazo run first-screen --platform web
bunx trazo serve
```

Open [the local viewer](http://127.0.0.1:4300) to explore the map. After another run,
compare the screenshots, text, and paths. Here the “Photo added” label disappeared.

![Trazo highlights a change on the Identification screen between two web runs](docs/images/map.png)

## Requirements

Use Node 26+ or Bun 1.4+ on macOS. Linux and Windows are untested.
The package installs its [runtime dependencies](docs/getting-started.md#runtime-dependencies) automatically.

| Target             | Tools                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| Web apps and sites | [Playwright](https://playwright.dev) with Chromium                                                |
| iOS and Android    | [Maestro](https://maestro.dev) 2.13+ (2.x), Java 17+, Xcode for iOS or Android Studio for Android |
| Backend            | HTTP requests or local commands                                                                   |

A React Native app runs faster on a phone with Trazo's helper in its test build: it comes with the package as
`@sivefunc/trazo/agent` ([how to add it](docs/getting-started.md#the-helper-inside-a-react-native-app)).

Trazo is in 0.x. The format can change. See [native setup](docs/getting-started.md#run-on-a-phone), [run the sample](docs/development.md), or [work on the website](docs/development.md#website).
