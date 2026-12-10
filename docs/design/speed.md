# Speed: profiles, shortcuts and quiet devices

Status: design, 2026-12-10. Extends `design.md` (6.2 format, 6.3 providers, 6.4 runner).

## 1. Why

On a full app (17 flows, one app on iOS, Android and the web, plus a staff site), a full round took
about 10 minutes on the web, 20 on iOS and 22 on Android. Measured on the store of those rounds:

- **Repeated sign-in.** 7 of the 17 flows start with `from:` another flow, which re-runs that flow's steps up
  to the screen. Most of the others sign in through the same 4 screens with steps of their own. On iOS, 40 % of
  the step time was in steps inherited through `from:`/`use:`, and 63 % in the 4 sign-in screens (a partial
  round of 14 flows).
- **Each phone step has a floor.** On iOS, a Maestro `run` call with one tap took 2.1 s at least (median
  2.8 s, 106 calls). Per touch, Maestro's iOS driver read the view hierarchy about 7 times and asked "is the
  screen static?" 6 times. Trazo itself spent about 1.1 s per step outside Maestro (arrival check, still-screen
  wait, screenshot, store).
- **Waits of the product.** A screen that waited 90 s for a background job the test backend never ran; a
  video that must play to its end (60 s) before a button shows; animations at full length.

A person waits for none of this when they only want to know whether the flows still pass.

## 2. Goals and non-goals

Goals:
- A run can be **fast** without changing what a flow tests: the same flow files, the same captures.
- Every speed-up is **configurable**: a named profile in the config, picked with a CLI flag. A run as a person
  would go through the app is always one flag away.
- **A parent runs once.** N flows that go through the same steps (a sign-in) run those steps in full once per
  run, and take a shortcut the other N-1 times.
- **One flow without its segment:** a person can run one flow and take the shortcut even the first time.

Non-goals:
- Running flows in parallel on several devices (later; one simulator at a time on this machine).
- Snapshots of a whole device. Android emulator snapshots restore RAM too, but whether the Maestro driver's
  connection survives a restore needs a spike, and iOS simulators have no equivalent. Shortcuts (3.2) reach the
  same point on all three platforms.

## 3. Design

### 3.1 Speed profiles

The config gets one optional key:

```yaml
speed:
  default: fast            # the profile a run uses without --speed; `full` when the key is left out
  profiles:
    fast:
      shortcuts: once      # once | always | never (3.2)
      animations: off      # on | off (3.3)
      settle: quick        # normal | quick (3.4)
    alone:
      shortcuts: always
      animations: off
      settle: quick
```

- `full` always exists and cannot be redefined: `shortcuts: never`, `animations: on`, `settle: normal`, which
  is what Trazo does today. A profile names only what it changes; what it leaves out is as in `full`.
- `trazo run --speed <profile>` picks one. The run log's first lines name it with its settings, `--json` has
  `speed`, and the store keeps it on the run (`runs.speed`, NULL for runs before it).
- A profile must not change a screen. A capture that differs between a `full` and a `fast` round is either a
  finding (an animation that used to be caught half way) or a profile bug; the diff and the viewer treat it as
  any other difference.
- `validate` checks the keys and their values, and that `default` names a profile.

### 3.2 Shortcuts: the parent once, the rest by a shortcut

A flow can stand in for another flow that others pull in with `use:`:

```yaml
name: sign-in-shortcut
shortcut: sign-in            # stands in for `use: sign-in`
steps:
  - on: api
    call: { method: POST, path: /test/session, body: { id: '${id}' } }
    save: { token: { json: token } }
  - on: app
    screen: home
    open: /test/enter?token=${token}
```

- **When it runs.** With `shortcuts: never`, nothing changes. With `once`, the first `use: sign-in` of the run
  runs `sign-in` in full (pass or fail: it is reported like any step) and every later one runs the shortcut.
  With `always`, every one runs the shortcut. A run is one platform, so "first" is per platform.
- **`from:` too.** `from: parent@screen` runs the parent's steps up to the screen. A `use: sign-in` among them
  that is included whole is replaced as above. When the screen is inside `sign-in` (`from: parent@pin`, the
  middle of the sign-in), the steps of `sign-in` up to that screen run, never the shortcut.
- **The same point.** On each platform the shortcut has steps for, its last step names the same screen as the
  last step of `sign-in` on that platform, and its arrival check is that screen's (its own landmarks, else the
  accepted capture's). On a platform where the shortcut has no steps, `sign-in` runs in full, and the run log says
  so once.
- **The same values.** Each value `sign-in` saves must be saved by the shortcut too: the steps after it may read
  it. The values themselves can differ.
- `validate` refuses: a `shortcut:` naming a flow that does not exist, two shortcuts for the same flow, a
  shortcut that pulls in (`use:`, `from:`) the flow it stands in for, a shortcut for a flow that is itself a
  shortcut, a last screen that differs on a platform, and a value the flow saves that the shortcut does not.
  Each error names the flow and the line.
- **Captures.** The shortcut's steps are recorded like the steps of the flow they replace (`steps.flow` is the
  shortcut's name, so the viewer can tell). Its last screen's capture is a capture of that screen like any other.
- **The log**, once per replacement: `use: sign-in through the shortcut sign-in-shortcut (2 steps instead of 5)`,
  and for the full one under `once`: `use: sign-in in full (the first in this run; later ones take sign-in-shortcut)`.
- A shortcut flow can be run by name like any flow: that is how a person checks it still lands on its screen.

Why `use:` and not `from:`: the flows that sign in differ in what they set up before (each its own seeded
record) and share only the sign-in, which `use:` already expresses. A `from:` gets it for free when its parent
signs in through `use:`.

Why a flow and not a block inside `sign-in`: it is validated, run and diffed like any flow, and the file of
`sign-in` stays what a reader reads to learn how a person signs in.

### 3.3 Quiet devices: animations off

With `animations: off`, the device prep (6.4) also:

- **Android:** sets `window_animation_scale`, `transition_animation_scale` and `animator_duration_scale` to 0
  (`settings put global`), reading each first and putting it back at `stop`, like the other prep settings.
  These are what Android's own test tooling turns off.
- **iOS:** turns on the simulator's Reduce Motion (`defaults write com.apple.Accessibility
  ReduceMotionEnabled -bool YES` through `simctl spawn`), read first and put back at `stop`. Apps and libraries
  that follow the setting shorten or drop their motion; iOS has no switch that ends every animation.
- **Web:** the browser context is created with `reducedMotion: 'reduce'`. Screenshots already run CSS
  animations to their end (6.3).

A run killed with `kill -9` cannot put these back; the gotcha in `AGENTS.md` lists the commands.

### 3.4 Waits

- **Maestro's own wait after a tap.** After a tap, Maestro waits for the screen to settle and can retry a tap
  when the screen did not change. With `settle: quick`, the provider writes each `tapOn` with
  `waitToSettleTimeoutMs: 500` and `retryTapIfNoChange: false` (both in Maestro 2.13). Trazo checks the arrival
  itself after the step (6.4), so a tap that did nothing still fails the step.
- **Trazo's still-screen wait** stays: it keeps a keyboard or the screen before out of a capture. With
  `settle: quick` the first comparison is with a read made at once, without the first 150 ms pause.
- What a flow waits for with `wait:` is the flow's: no profile shortens it.

### 3.5 Waits of the product

Some waits are the product's: a video that must play to its end, a screen that waits for a background job, an
animation the app draws itself. Trazo does not reach into the product. The shortcut is where a flow says "the
fast way": its steps can call a test endpoint or open a test-only route with parameters, and the product, in
its test build or test backend only, decides what they do. A wait that comes from the test setup being
different from production (a background worker that does not run) is fixed in the setup, not in a profile.

## 4. What is measured before and after

A round of all flows per platform, `full` and `fast`, same commits, same machine. Per platform: minutes, steps,
the share of inherited and sign-in steps, Maestro `run` calls and their median, and the captures that differ
between the two rounds (each one a finding or explained).

## 5. Left open

- Snapshots of a device's state (Android emulator snapshots; the iOS app container) for points no shortcut can
  reach, after a spike shows the Maestro driver survives a restore.
- Parallel runs on several simulators.
