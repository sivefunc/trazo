// A link for tests: `/test/notify?payload=…` posts that notification and goes back. Trazo's `notify`
// opens it on Android (`notificationLink` in flows.config.yaml), where a test cannot deliver a push.
// A real product has it in its test build only.
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect } from 'react'
import { postTestNotification } from '../../src/notifications'

export default function TestNotify() {
  const { payload } = useLocalSearchParams<{ payload?: string }>()
  useEffect(() => {
    if (payload) postTestNotification(payload)
    if (router.canGoBack()) router.back()
    else router.replace('/')
  }, [payload])
  return null
}
