// intro-3
import { router } from 'expo-router'
import { Text } from 'react-native'
import { Button, Screen, Title } from '../../src/ui'

export default function Intro3() {
  return (
    <Screen>
      <Title>We meet you</Title>
      <Text>A partner office near you gives you an appointment to solve it together.</Text>
      <Button testID="intro-next" label="Next" onPress={() => router.push('/register/for-whom')} />
      <Button testID="intro-skip" label="Skip" onPress={() => router.push('/register/for-whom')} />
    </Screen>
  )
}
