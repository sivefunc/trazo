# Working on Trazo

Read the [engineering rules](../AGENTS.md) and the relevant part of the [design](design/design.md)
before changing the library. Bun manages workspaces. Node 26+ runs the TypeScript source directly.

## Run the sample

[Requests](../examples/requests/) uses synthetic data. A customer submits a repair request,
staff review it, a partner records a visit, and the customer rates it. See the
[screen and flow catalog](design/sample.md) or follow the
[full case](../examples/requests/flows/cases/case-happy-path.flow.yaml).

Run these commands from the repository root. The [config](../examples/requests/flows.config.yaml)
starts the API, both staff sites, and the app’s web build for a web run. The first export can
take a few minutes. The test hooks reset sample data, so use a separate test instance.

```bash
bun install
bun run trazo validate --config examples/requests/flows.config.yaml
bun run trazo run case-happy-path --platform web --config examples/requests/flows.config.yaml
bun run --cwd packages/viewer build
bun run trazo serve --config examples/requests/flows.config.yaml
```

Open [the viewer](http://127.0.0.1:4300) and select the case. For browser and device
requirements, see [Getting started](getting-started.md).

### Run a native build

Build the app locally once for the target in use. Boot one simulator or emulator, then pass
its identifier. The sample config installs the build when the session starts.

```bash
bun run --cwd examples/requests/mobile build:ios
bun run trazo run stay-signed-in --platform ios --device <udid> --config examples/requests/flows.config.yaml
```

For Android, set `ANDROID_HOME` and use the emulator serial shown by `adb devices`.

```bash
bun run --cwd examples/requests/mobile build:android
bun run trazo run stay-signed-in --platform android --device <serial> --speed fast --config examples/requests/flows.config.yaml
```

### Explore the app manually

Start `bun run api` from the repository root. In a second terminal, run
`cd examples/requests/mobile && bunx expo start`.

| Component                                       | Where to find it                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| [API](../examples/requests/api/)                | `http://127.0.0.1:4010/api`, including reset, seed, clock, and network test hooks                                  |
| [Back office](../examples/requests/backoffice/) | [Staff login](http://127.0.0.1:4010/backoffice) with `staff` and PIN `2468`                                        |
| [Partner site](../examples/requests/partner/)   | [Partner login](http://127.0.0.1:4010/partner) with `north` and PIN `1357`                                         |
| [Expo app](../examples/requests/mobile/)        | Use the [login flow](../examples/requests/flows/account/login.flow.yaml) for the seed request and test credentials |

The API listens on loopback because its test hooks can reset data. The Android emulator uses
`http://10.0.2.2:4010` automatically. Set `EXPO_PUBLIC_API_URL` to override the app’s API URL.
`API_HOST=0.0.0.0` exposes the API and test hooks on every network interface.

## Check and build

```bash
bun run fmt:check
bun run lint
bun run test
bun run --cwd packages/cli build
```

The package is in `packages/cli/dist/`. See the [release notes for maintainers](../AGENTS.md#the-published-package)
for how to check the tarball.

## Website

Open [index.html](index.html) directly in a browser. The viewer uses the full-size [logo](images/trazo.png)
and the same [favicon](images/favicon.png). The site uses a [smaller logo](images/mark.webp).

[Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/)
publishes the site at [trazo.joan.engineer](https://trazo.joan.engineer/) from `main`.
Run `bun run deploy:check` locally for a dry run. The [site build](build.ts) writes the page,
images, [agent index](llms.txt), crawler files and [cache rules](_headers) to the root `dist/`.
It minifies the CSS and JavaScript and gives each a content hash for caching.

The Worker is `trazo`, with [its domain and assets](../wrangler.jsonc) defined in the repo.
Its GitHub connection uses the repository root, `SKIP_DEPENDENCY_INSTALL=1`,
`bun run build:cloudflare`, and `npx wrangler@4.173.1 deploy`. After pushing, check
the **Workers Builds: trazo** result and the live site.
