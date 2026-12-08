// closed
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'
import { Text } from 'react-native'
import { getRequest, type RequestDetails } from '../../../src/api'
import { Button, Screen, Title } from '../../../src/ui'

export default function Closed() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [request, setRequest] = useState<RequestDetails | null>(null)

  useFocusEffect(
    useCallback(() => {
      getRequest(id).then(setRequest, () => {})
    }, [id]),
  )

  return (
    <Screen>
      <Title>Request closed</Title>
      {request ? (
        <Text testID="closed-result">
          {request.result === 'not-approved' ? 'Not approved' : 'Approved and closed'}
        </Text>
      ) : null}
      {request?.reason ? <Text testID="closed-reason">{request.reason}</Text> : null}
      <Button testID="closed-home" label="Go home" onPress={() => router.dismissTo('/home')} />
    </Screen>
  )
}
