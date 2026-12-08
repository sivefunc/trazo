// welcome
import { router } from 'expo-router'
import { Button, Screen, Title } from '../src/ui'

export default function Welcome() {
  return (
    <Screen>
      <Title>Are you already registered?</Title>
      <Button testID="welcome-new" label="I'm new" onPress={() => router.push('/intro/1')} />
      <Button
        testID="welcome-login"
        label="I have an account"
        onPress={() => router.push('/login')}
      />
    </Screen>
  )
}
