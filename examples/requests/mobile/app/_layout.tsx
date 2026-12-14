// One stack for every screen. Each screen shows its own title in the page, so the header only
// carries the back button.

import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { NotificationTaps } from '../src/notifications'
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
            {/* Since iOS 26 a swipe right anywhere on a page goes back. Here it marks a message as
                read, so only a swipe from the edge goes back. */}
            <Stack.Screen name="requests/[id]/chat" options={{ fullScreenGestureEnabled: false }} />
          </Stack>
          <NotificationTaps />
        </LargeTextProvider>
      </SessionProvider>
    </VersionProvider>
  )
}
