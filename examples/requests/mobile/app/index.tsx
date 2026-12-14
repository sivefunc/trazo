// welcome; someone already logged in when the app starts goes on to home
import { Redirect, router } from 'expo-router'
import { useState } from 'react'
import { useSession } from '../src/session'
import { Button, Screen, Title } from '../src/ui'
import { useVersion } from '../src/version'

export default function Welcome() {
  const version = useVersion()
  const { person } = useSession()
  // Read once: logging in from here goes to home on its own.
  const [loggedIn] = useState(person !== null)
  if (loggedIn) return <Redirect href="/home" />
  return (
    <Screen>
      <Title>Are you already registered?</Title>
      <Button
        testID="welcome-new"
        label="I'm new" // v5 (catalog row 5): the three intro screens become one.
        onPress={() => router.push(version >= 5 ? '/intro' : '/intro/1')}
      />
      <Button
        testID="welcome-login"
        label="I have an account"
        onPress={() => router.push('/login')}
      />
    </Screen>
  )
}
