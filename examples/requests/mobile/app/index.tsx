// welcome
import { router } from 'expo-router'
import { Button, Screen, Title } from '../src/ui'
import { useVersion } from '../src/version'

export default function Welcome() {
  const version = useVersion()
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
