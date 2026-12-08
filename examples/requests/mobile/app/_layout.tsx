// One stack for every screen. Each screen shows its own title in the page, so the header only
// carries the back button.

import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { SessionProvider } from '../src/session'
import { LargeTextProvider } from '../src/text'
import { VersionProvider } from '../src/version'

export default function Layout() {
  return (
    // The version is read from the API before the first screen (catalog: versions of the sample).
    <VersionProvider>
      <SessionProvider>
        <LargeTextProvider>
          <StatusBar style="dark" />
          <Stack screenOptions={{ title: '', headerBackTitle: 'Back' }}>
            {/* After logging in or registering, home is the start of the stack: no way back. */}
            <Stack.Screen
              name="home"
              options={{ headerBackVisible: false, gestureEnabled: false }}
            />
          </Stack>
        </LargeTextProvider>
      </SessionProvider>
    </VersionProvider>
  )
}
