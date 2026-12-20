# The viewer

[First run](getting-started.md) · [Read the map](#reading-the-map) · [Review changes](#accept-undo-and-label) · [Export](#trazo-publish) · [Screenshots](#trazo-shot)

The viewer shows a project's history in a browser: the map of its flows at any run, what changed
between two runs, each screen's captures with four ways to compare them, and each run's steps.
It is one web app (`packages/viewer`) over one JSON model built from the store, the config and the
flow files.

It runs two ways:

|                  | `trazo serve`                                  | `trazo publish --out <dir>`         |
| ---------------- | ---------------------------------------------- | ----------------------------------- |
| What             | A local server on `127.0.0.1`                  | A folder of static files            |
| Who              | The person on the machine that holds the store | Anyone the folder is shared with    |
| Accept and label | Yes                                            | No: read-only                       |
| Model            | Built on start                                 | Built once, written to `model.json` |

The installed package has the web app built. In this repository, build it once (and again after
changing `packages/viewer/app`):

```bash
bun run --cwd packages/viewer build
```

## `trazo serve`

```bash
trazo serve [--port 4300]
```

Open http://127.0.0.1:4300/. The viewer opens on the overview, or on the view the config's
`startView:` names (`map`, `review`, `flows`, `runs` or `agent`), here and in an export; `map` opens
the whole map fitted to every screen, also from a `#map` link (`#map?flow=<flow>` opens a flow). An address with a view after `#` opens that one. The server listens on `127.0.0.1` only, answers only requests addressed
to `127.0.0.1` or `localhost` (so a page on another site that points its name at this machine gets
nothing), and takes writes only from its own page. Runs made while it is up, and labels written with
`trazo label`, show when the page is reloaded: each time the page asks for the model, `serve`
checks the store and builds the new runs in first.

Building the model diffs every pair of consecutive captures. The first build on a store takes a
while; the pixel and tree diffs are then kept in the store's `objects/`, keyed by both captures,
so the next build only redoes what is new. Renames, merges and splits are worked out on every
build and never stored. `serve` also keeps the thumbnails it makes (360 px wide WebP) next to the
screenshots. The model also lists, for each repo in the config, the commits between the commits
the runs recorded (`git log`), so the screen page can show what landed between two runs.

### Accept, undo and label

These exist only in the local viewer. Agents label from the CLI (`trazo label`); only a person
accepts (spec 6.8).

- **Accept** makes the later run's capture of the screen the one new runs are compared with. It
  writes a row to the store's `accepted` table, by `person`, with the run it was accepted from.
  After that, the review list does not show the screen's changes run by run: when the newest
  capture differs from the accepted one, it shows one change, "Differs from what was accepted in
  run N", from that run to the newest (a change in between that someone labeled stays too).
  `trazo why` compares the same two captures.
  A change counts as accepted only by a row from its own run: when the same look comes back in a
  later run, that change waits for its own decision (the screen page's ✓ says which runs a look
  was accepted from). For a possible split, each new
  screen's capture is accepted, in one request and one transaction: all of them or none. A
  screen that is gone has no capture, so it is labeled instead.
  Accept also keeps 2 to 5 landmarks picked from the capture's element tree (stable ids and short
  texts, none inside the step's masks or an element the target's `statuses:` names, only what
  the run's other `ok` visits of the screen also show, and nothing on half or more of the
  target's other screens). A run checks that it landed on the screen with them when
  the flow step lists no `landmarks:` of its own. The screen page's "Landmarks" panel shows both
  lists on the shown profile: the one a flow lists (and how many other flows list some), and the
  one the steps that list none use, from the accepted capture.
- **Undo accept** (in the "⋯" menu) removes those rows, all in one transaction; each screen goes
  back to the capture accepted before it.
- **Label as bug / intended** asks for a reason and writes a row to `labels`, by `person`. Labels
  are history: a newer label shows instead of an older one, and none is deleted. `serve` takes a
  label only for a screen, profile and runs it knows.

A change is "waiting for a person" until a person accepts it or labels it. An agent's label is
advice: the change still waits. Masked changes (only masked areas moved) never wait.

Keys on the Review page: `J` / `K` next and previous, `A` accept, `X` label as bug, `Enter` open.
`?` lists every key.

## `trazo publish`

```bash
trazo publish --out ./viewer-site
```

The folder holds:

- the built app (`index.html`, `assets/`)
- `model.json`, built with `readOnly: true`
- `thumbs/<hash>.webp`, a thumbnail of every screenshot the model names
- `objects/<hash>.webp`, the full screenshots and the highlight images the screen page shows (`.png` for
  the ones the store has as PNG)
- `.trazo-export`, which marks the folder as an export
- `preview.jpg`, with `publishUrl:` in the config (below)

`model.json` holds what the app shows, made safer to share in two ways:

- a step's URL loses its query string and fragment, which can hold a token or a code after a login
  redirect (`/a?code=…` is published as `/a`);
- a failed step's error is only its first line, cut to 160 characters. The rest can hold a
  command's output, a backend's answer or a file path. The full error stays in the store, and
  `trazo serve` shows it.

The first line of an error can still name a command or a URL path; read it before sharing an
export with people outside the project.

Nothing else leaves the store: no element trees, logs, replays or database. For the sample (96
runs) the folder is about 34 MB.

### Leaving older runs out

Runs made before a project used made-up data can show what the export should not. `--since`
starts the export at a run:

```bash
trazo publish --out ./viewer-site --since 20260105-101500-ab12   # that run and every later one
trazo publish --out ./viewer-site --since 2026-01-05T10:00:00Z   # runs started at or after it
```

`publishSince:` in the config does the same for every export (at the top, or in an environment,
whose value then replaces the top one), so a script cannot forget it; `--since` wins over it. A
run id cuts at that run, in the order the store keeps runs (start time, then id), so earlier runs
of the same day are left out too.

Only the runs at or after the cut are read: their steps and captures, the changes between their
captures, their commits and the commits between them, and coverage from their steps. Decisions
that name an older run are left out: a label between runs before the cut, and an acceptance of a
capture from one (the screen then reads as not accepted in the export; an acceptance from before
runs were kept with it stays only when a kept capture has the same image). No screenshot, thumbnail,
highlight or id of an older run is written. The viewer shows "Runs since <date>" next to
"Read-only". A cut that is neither a run of the store nor a date-time, or that leaves no run, stops
the export.

### Redacting text

A screen can show what the people the folder goes to should not read: a dashboard's real figures,
an account's balance. `redact:` in the config names that text, and `publish` hides it:

```yaml
redact:
  - target: backoffice
    screens: [dashboard] # left out: every screen of the target
    text: '\d' # a regular expression: here, every digit
```

The key goes at the top of the config, or in an environment, whose list then replaces the top one
for its exports (as `network:` does). There is no flag to turn it off: with rules in the config,
every export applies them. The store keeps the originals, and `trazo serve` shows them as they are.

For each screenshot of a named screen (captures, failed steps, accepted ones), `publish` looks in
the capture's element tree for elements whose own text matches, and paints an opaque black box over
the match:

- On one line, only the matched characters: the line's drawing is split into words at its widest
  gaps, and the characters are placed in their word in proportion, with a margin. When the drawn
  words do not line up with the text, every reading that does is covered; when none does, the whole
  element.
- Text on several lines: the whole element.
- A run of text without bounds of its own (on the web, text beside elements in one parent): placed
  in its parent, between the elements with bounds around it; when that is unclear, the parent.
- A screenshot with no element tree, or one whose units cannot be scaled to it: the whole
  screenshot.

The painted screenshots get new names (the SHA-256 of the file written), and their thumbnails
are made from them; no original of a named screen is written to the folder. A change's highlight
image on such a screen is drawn again from the painted screenshots. In `model.json` every match
in the strings tied to those screens becomes `█` (one per character): the change sentences, step
errors, URLs and notes, landmarks, label reasons and acceptance notes; their element tree names are
left out. The viewer shows a "Redacted" chip next to "Read-only".

Only text in the element tree is found. Text drawn as pixels the tree does not list (a chart
drawn in SVG or on a canvas, a picture of a number) is not: look at the export before sharing it.

`--out` must be a new folder, an empty one, or an earlier export, which is replaced. Any other
folder, and a folder that holds the store, is refused before anything is built.

Every path in the app is relative, so the folder works from any host that serves static files,
under any path. `publish` does not upload: where the folder is hosted is the project's call.

### Link previews

A link to the export pasted in a chat or a social site shows a card. `index.html` carries its tags
(`og:` and `twitter:`): the targets' names as the title, and as the description how many screens
and flows the export has and the day of its last run. The picture needs the address where the folder
will be served, which `publish` cannot know:

```yaml
publishUrl: https://example.org/trazo/ # at the top, or in an environment, whose value replaces it
```

With it, `publish` opens the export it just wrote in headless Chromium (served from the folder, so
the picture shows only what the export holds, redacted and cut) and saves the whole map, fitted to
every screen, at 1200 × 630 as `preview.jpg`, the size these cards use. Without it the card has text and no
picture. Chat apps keep a card for a while: a new export may take days to show in a link already
shared.

### What is read-only when hosted

The hosted viewer shows a "Read-only" chip (and "Redacted" when `redact:` rules hid text, "Runs since <date>" when the export was cut) and has no Accept, Undo or Label buttons; the keys
for them do nothing. Everything else works as it does locally: the map and its time slider, the
screen page and its four diff modes, the review list and its filters, the runs. Decisions made
locally show up in the next export.

## Reading the map

The `?` button (or the `?` key) lists what each mark means. In short:

- A phone or a monitor under a screen: a screen of an app, or of a site, with its capture.
- A bolt on an arrow, in a flow's view only: a **step without a screen**, a `call:` or `run:` on a backend
  target between the two screens it runs between (clear the data, create a person, open a session, read a
  message the system sent). Tapping it opens a card with the step's number, its `note:`, the request it made
  (`GET /path?…`, `run: <command>`, values filled and secrets hidden), its result and its time. Runs from before
  the request was recorded say so. The whole map has no bolts: an arrow there is shared by flows.
- A phone or a monitor in a circle on an arrow: the flow moves to that system there.
- A screen drawn wider on the display than its 360 px thumbnail loads its full capture.

Give each backend step a `note:`, one plain sentence on what it is for: it is the first line of its card.

## What a capture shows

When the config lists `statuses:` for a target, each capture is `ok` or shows `loading`, `error`,
`auth-wall`, `empty-state` or `not-found` (the deep-link guard's). A status other than `ok` is a
badge under the screen on the map and on the run page's step. A `loading`, `error` or `not-found`
capture is never compared as a design change: the capture before it is compared with the one after, and it
cannot be accepted.

## Routes no flow reached

An app target whose config lists its routes shows the gaps on the whole map:

```yaml
targets:
  mobile:
    kind: app
    screens: { expoRouter: mobile/app } # an Expo Router `app/` folder, relative to the config
```

The model reads the folder's route files when it is built (groups like `(tabs)` and `index`
dropped, `[id]` kept as a parameter, `.web` or `.ios` suffixes dropped, `_layout`, `+not-found` and `+api` files skipped). A route is reached on a
profile once a passed step matched it: its URL on the web build, or, on a phone, a flow step that
names the screen with `route:`:

```yaml
- on: mobile
  screen: home
  route: /home # phones record no URL
```

"Whole map" draws each route that no step of the runs up to the shown run reached, on the shown
profile, as a gray placeholder under the map, and lists them as "Not visited" in the side list.
Without `screens:` nothing changes.

## `trazo shot`

A picture of one view, for a report or a pull-request comment:

```bash
trazo shot 'map?whole' --out map.png
trazo shot 'screen?screen=mobile/home' --out home.png --width 400
```

It starts the viewer on a free port, read-only, opens the view in headless Chromium at the width given
(1280 by default, 800 px high), waits until the page says it is ready (`data-ready` on `<html>`,
once the map is laid out and fitted to the window, and the images in sight have loaded), writes the PNG and stops both. The
picture stays on the machine: nothing is uploaded. The view is what the address shows after `#`
(`overview`, `map`, `review`, `screen`, `flows`, `runs`, `agent`), with `map?whole` (`map?whole&all`: fitted to
every screen, as the link preview is), `map?flow=<flow>` or `screen?screen=<target/screen>` to pick what it shows. The picture has the published look: no Accept or
Label buttons, and the viewer it starts refuses every write.

## Not in the viewer yet

- **Uploading**: `publish` writes a folder and stops.
- The element tree of a capture is not shown on the screen page; `trazo screens` and
  `trazo diff --json` print it.
