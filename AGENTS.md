# Engineering rules

These apply to every change, human or agent. The design is in `docs/design/`. Read the spec section you touch before
changing it.

## Rules

- **Less is more.** Smallest format and API that cover the flows. No option without a real use.
  No dependency the code can do without; add one only with a stated reason.
- **Providers only.** Trazo's core never calls Maestro or Playwright directly; only providers do
  (spec 6.3).
- **The sample stays plain.** Core components and plain HTML, no UI kit. A reader understands any
  screen of `examples/requests/` in one read.
- **No password fields.** PINs in the sample are plain numeric text fields, in the app and on the
  sites. Focusing a password field from automation can turn on the operating system's secure
  input mode and block the machine's window manager.
- **No PII, ever.** No real ID cards, faces, names, addresses or photos of people in the repo,
  fixtures or screenshots. Fixtures are synthetic.
- **Neutral, factual wording.** The repo is public: no people's names, internal project names or
  private paths, and no quoting of private conversations. Other software is described by facts,
  never disparaged.
- **Tests where a defect would be silent:** compiling flows, diffs, state machines, the test clock.
  No test ceremony beyond that.
- **Commits** follow Conventional Commits.

## Runtime

- Node 26 or newer runs the `.ts` files directly (type stripping). Library and API code use
  erasable TypeScript only: no `enum`, no `namespace`, no constructor parameter properties.
  Imports between `.ts` files carry the `.ts` extension.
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
| `bun run test`                                            | Every package's tests and the sample's history scripts   |
| `bun run api`                                             | The sample API and both sites on `http://127.0.0.1:4010` |
| `bunx tsc --noEmit` (in `examples/requests/mobile`)       | Type check the sample app                                |
| `bunx expo export -p web` (in `examples/requests/mobile`) | Build the app's web version into `dist/`                 |

## Agent skills

Local agent working notes go in `.superpowers/`, which is git-ignored.
