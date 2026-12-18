# @trazo/agent-react-native

A helper that a React Native app includes in its test build only, so Trazo can drive the app from inside
(speed spec 3.8, `drive: agent`): it gives Trazo the screen's elements (role, text, `testID`, box), presses and
types through the app's own code, and says when the app is idle. Maestro keeps the system's screens (dialogs,
pickers, camera, notifications) and the screenshots.

## Use it in an app

1. Add the package to the app (in this repository the example app takes it from the workspace).
2. Start it from the app's entry, before anything else, in the test build only:

   ```ts
   // index.ts, the app's "main"
   import './src/helper' // src/helper.native.ts starts it; src/helper.ts (web) does nothing
   import 'expo-router/entry'
   ```

   ```ts
   // src/helper.native.ts
   import { startTrazoAgent } from '@trazo/agent-react-native'
   if (process.env.EXPO_PUBLIC_TRAZO_HELPER === '1')
     startTrazoAgent({ url: 'http://127.0.0.1:8735' })
   ```

   An app can keep the helper out of its store build altogether: resolve `@trazo/agent-react-native` to an empty
   module in Metro outside the test build.

3. Run with a speed profile that has `drive: agent`, or `TRAZO_DRIVE=agent`. Trazo listens on 8735 (an Android
   emulator reaches it through `adb reverse`, which Trazo sets up). A build without the helper runs through
   Maestro alone, and the run log says so.

## What it does not do

- A press goes to the nearest `onPress` from where a finger at the element's center lands, not through the
  system's touch path. A covered element (another view, an open `Modal`, the keyboard) fails, naming what covers
  it. An element with no `onPress` (a gesture handler, a native control) is tapped through the device.
- Typing hands the text to the native field's `onChange`; a field the app does not control keeps its native
  text empty.
- What the native side animates is not in its tree: Trazo checks the screenshots for that (`stillShots`).
