// intro-2
import { router } from 'expo-router'
import { Text } from 'react-native'
import { Button, Screen, Title } from '../../src/ui'

export default function Intro2() {
  return (
    <Screen>
      <Title>We review it</Title>
      <Text>Our staff read every request. If something is missing, they ask you in Messages.</Text>
      <Button testID="intro-next" label="Next" onPress={() => router.push('/intro/3')} />
      <Button testID="intro-skip" label="Skip" onPress={() => router.push('/register/for-whom')} />
    </Screen>
  )
}
