// The app's entry: Trazo's helper first (see src/helper.native.ts), then Expo Router's own entry.
// No `.ts` here, unlike the rule for imports: Metro resolves helper.native.ts on a phone and helper.ts (empty) on
// the web by the platform, and an extension would pin one.
import './src/helper'
import 'expo-router/entry'
