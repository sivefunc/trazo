// attended
import { router, useLocalSearchParams } from 'expo-router'
import { Button, Screen, Title } from '../../../src/ui'

export default function Attended() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return (
    <Screen>
      <Title>Did you attend?</Title>
      <Button
        testID="attended-yes"
        label="Yes"
        onPress={() => router.push(`/requests/${id}/rating`)}
      />
      {/* "No" opens Messages, so the person can tell staff what happened. */}
      <Button testID="attended-no" label="No" onPress={() => router.push(`/requests/${id}/chat`)} />
    </Screen>
  )
}
