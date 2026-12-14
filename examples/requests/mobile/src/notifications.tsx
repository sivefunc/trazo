// Notifications on iOS and Android (the web build has `notifications.web.tsx`). Tapping one opens
// the screen named by its `url`, with the app in the background or closed.

import * as Notifications from 'expo-notifications'
import { router, useRootNavigationState } from 'expo-router'
import { useEffect, useRef } from 'react'

export const hasNotifications = true

/** Asks for the permission; true when the person allows it. */
export async function turnOnNotifications(): Promise<boolean> {
  return (await Notifications.requestPermissionsAsync()).granted
}

/** Follows a tapped notification. After a cold start it waits until the navigator is ready. */
export function NotificationTaps() {
  const ready = useRootNavigationState()?.key !== undefined
  const response = Notifications.useLastNotificationResponse()
  const followed = useRef<number>(undefined)
  useEffect(() => {
    if (!ready || !response || followed.current === response.notification.date) return
    followed.current = response.notification.date
    const url = response.notification.request.content.data?.url
    if (typeof url === 'string') router.push(url)
  }, [ready, response])
  return null
}

/**
 * Posts a notification from its payload (the APNs body, in base64url), for `app/test/notify.tsx`.
 * It shows 3 seconds later: by then Trazo has left the app, so it arrives in the background, as a
 * real push does.
 */
export async function postTestNotification(payload: string): Promise<void> {
  const text = atob(payload.replaceAll('-', '+').replaceAll('_', '/'))
  const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0))
  const { aps, body } = JSON.parse(new TextDecoder().decode(bytes))
  await Notifications.scheduleNotificationAsync({
    identifier: 'test', // the same link opened twice shows one notification
    content: { title: aps.alert.title, body: aps.alert.body, data: body },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 3 },
  })
}
