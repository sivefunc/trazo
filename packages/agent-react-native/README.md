# Trazo's helper (`@sivefunc/trazo/agent`)

A helper that a React Native app includes in its test build only, so Trazo can drive the app from inside
(speed spec 3.8, `drive: agent`): it gives Trazo the screen's elements (role, text, `testID`, box), presses and
types through the app's own code, and says when the app is idle. Maestro keeps the system's screens (dialogs,
pickers, camera, notifications) and the screenshots.

## Use it in an app

1. Add Trazo to the app: `bun add -d @sivefunc/trazo`. The helper is its subpath `@sivefunc/trazo/agent`: its
   source, which the app's Metro bundles, with the app's own React and React Native. (In this repository its
   source is this package, `packages/agent-react-native`; the sample app imports it by the published name.)
2. Start it from the app's entry, before anything else, in the test build only:

   ```ts
   // index.ts, the app's "main"
   // No extension, unlike the repository's other imports: Metro picks helper.native.ts on a phone and the empty
   // helper.ts on the web by the platform.
   import './src/helper' // src/helper.native.ts starts it; src/helper.ts (web) does nothing
   import 'expo-router/entry'
   ```

   ```ts
   // src/helper.native.ts
   import { startTrazoAgent } from '@sivefunc/trazo/agent'
   if (process.env.EXPO_PUBLIC_TRAZO_HELPER === '1')
     startTrazoAgent({ url: 'http://127.0.0.1:8735' })
   ```

   Keep it out of every other build (the store's, the web's) by resolving it to an empty module in Metro:

   ```js
   // metro.config.js
   const resolve = config.resolver.resolveRequest
   config.resolver.resolveRequest = (context, name, platform) =>
     name === '@sivefunc/trazo/agent' && process.env.EXPO_PUBLIC_TRAZO_HELPER !== '1'
       ? { type: 'empty' }
       : (resolve ?? context.resolveRequest)(context, name, platform)
   ```

3. Build the test app with `EXPO_PUBLIC_TRAZO_HELPER=1` in its environment (Expo puts `EXPO_PUBLIC_` variables in
   the bundle when it is built, `EXPO_PUBLIC_TRAZO_HELPER=1 bunx expo run:ios`): without it the helper never starts.
   `TRAZO_DRIVE` below is read by Trazo when it runs, not by the build.

4. Run as usual: `drive: agent` is the default. Trazo listens on 8735 (an Android emulator reaches it through
   `adb reverse`, which Trazo sets up). A build without the helper runs through Maestro: the first flow waits 20 s
   for a hello, the next ones do not, and the run log says which one drove. To turn the helper off, set
   `drive: maestro` in a speed profile, or `TRAZO_DRIVE=maestro` for one run.

   One app with the helper per run: every helper calls the same port, and the hello does not say which app it
   comes from. With two phone targets, the second one runs through Maestro alone. Keep one copy of the app
   running (Trazo relaunches it before each flow): an older copy that says hello after the current one takes the
   link.

## What it does not do

- A press goes to the nearest `onPress` from where a finger at the element's center lands, not through the
  system's touch path. A covered element (another view, an open `Modal`, the keyboard) fails, naming what covers
  it. An element with no `onPress` (a gesture handler, a native control) is tapped through the device.
- Typing hands the text to the native field's `onChange`; a field the app does not control keeps its native
  text empty.
- Typing keeps the field's `maxLength`, and the field must be on top at its center, as for a press.
- A native alert (`Alert.alert`, `Alert.prompt`) is not in React's tree. The helper counts the ones up (it wraps
  `Alert`; an alert without buttons gets React Native's own `OK`), and while one is, Trazo reads, taps and types
  through the device.
- Screens of a native stack under the top one stay mounted at full size; the helper leaves them out, as the
  system's accessibility tree does, except under a transparent modal.
- What the native side animates is not in its tree: Trazo checks the screenshots for that (`stillShots`).
