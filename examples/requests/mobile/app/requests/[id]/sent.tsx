// sent
import { router, useLocalSearchParams } from 'expo-router'
import { Text } from 'react-native'
import { Button, Screen, Title } from '../../../src/ui'

export default function Sent() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return (
    <Screen>
      <Title>Request sent</Title>
      <Text>Your request number is</Text>
      <Text testID="sent-id">{id}</Text>
      <Button
        testID="sent-my-requests"
        label="Go to My requests"
        onPress={() => router.replace('/requests')}
      />
    </Screen>
  )
}
