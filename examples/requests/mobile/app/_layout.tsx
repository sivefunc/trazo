// One stack for every screen. Each screen shows its own title in the page, so the header only
// carries the back button.

import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { SessionProvider } from '../src/session'
import { LargeTextProvider } from '../src/text'

export default function Layout() {
  return (
    <SessionProvider>
      <LargeTextProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{ title: '', headerBackTitle: 'Back' }}>
          {/* After logging in or registering, home is the start of the stack: no way back. */}
          <Stack.Screen name="home" options={{ headerBackVisible: false, gestureEnabled: false }} />
        </Stack>
      </LargeTextProvider>
    </SessionProvider>
  )
}
