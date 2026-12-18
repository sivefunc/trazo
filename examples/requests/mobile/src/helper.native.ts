// Trazo's helper inside the app (speed spec 3.8): it gives Trazo the screen's elements, taps and types through
// the app's own code, and says when the app is idle. Imported first by `index.ts`: React Native's renderer must
// not be loaded before it. Only in a build for tests: the `build:*` scripts set EXPO_PUBLIC_TRAZO_HELPER=1, and
// metro.config.js resolves `@sivefunc/trazo/agent` to an empty module in any other build, so a store build does
// not carry it.
import { startTrazoAgent } from '@sivefunc/trazo/agent'

if (process.env.EXPO_PUBLIC_TRAZO_HELPER === '1') startTrazoAgent({ url: 'http://127.0.0.1:8735' })
