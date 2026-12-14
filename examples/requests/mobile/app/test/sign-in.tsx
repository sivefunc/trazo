// A link for tests: `/test/sign-in?personId=…&name=…` logs that person in and opens home. The flow
// `sign-in-shortcut` uses it in place of the login screens. A real product has it in its test build
// only, with a token from its test API.
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect } from 'react'
import { useSession } from '../../src/session'

export default function TestSignIn() {
  const { personId, name } = useLocalSearchParams<{ personId?: string; name?: string }>()
  const { setPerson } = useSession()
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per link
  useEffect(() => {
    if (personId && name) setPerson({ personId: Number(personId), name })
    if (router.canDismiss()) router.dismissAll()
    router.replace(personId && name ? '/home' : '/')
  }, [personId, name])
  return null
}
