// tutorial
import { router } from 'expo-router'
import { Text } from 'react-native'
import { Button, Screen, Title } from '../../src/ui'

export default function Tutorial() {
  return (
    <Screen>
      <Title>How it works</Title>
      <Text>1. Send a request: what happened, and photos if you have them.</Text>
      <Text>2. Follow it in My requests. Answer in Messages if we ask you something.</Text>
      <Text>3. Choose where to meet, go to the appointment, and tell us how it went.</Text>
      <Button
        testID="tutorial-done"
        label="Got it"
        onPress={() => router.push('/register/survey')}
      />
    </Screen>
  )
}
