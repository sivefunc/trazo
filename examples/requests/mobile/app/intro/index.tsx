// intro: v5 (catalog row 5) puts `intro-1`, `intro-2` and `intro-3` on one screen.
import { router } from 'expo-router'
import { Text } from 'react-native'
import { Button, Screen, Title } from '../../src/ui'

export default function Intro() {
  return (
    <Screen>
      <Title>Tell us what happened</Title>
      <Text>Send a request from your phone: what happened, where, and a few photos.</Text>
      <Title>We review it</Title>
      <Text>Our staff read every request. If something is missing, they ask you in Messages.</Text>
      <Title>We meet you</Title>
      <Text>A partner office near you gives you an appointment to solve it together.</Text>
      <Button testID="intro-next" label="Next" onPress={() => router.push('/register/for-whom')} />
      <Button testID="intro-skip" label="Skip" onPress={() => router.push('/register/for-whom')} />
    </Screen>
  )
}
