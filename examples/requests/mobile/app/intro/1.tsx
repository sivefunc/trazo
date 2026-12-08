// intro-1
import { router } from 'expo-router'
import { Text } from 'react-native'
import { Button, Screen, Title } from '../../src/ui'

export default function Intro1() {
  return (
    <Screen>
      <Title>Tell us what happened</Title>
      <Text>Send a request from your phone: what happened, where, and a few photos.</Text>
      <Button testID="intro-next" label="Next" onPress={() => router.push('/intro/2')} />
      <Button testID="intro-skip" label="Skip" onPress={() => router.push('/register/for-whom')} />
    </Screen>
  )
}
