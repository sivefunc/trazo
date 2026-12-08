// closed
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'
import { Text } from 'react-native'
import { getRequest, type RequestDetails } from '../../../src/api'
import { Button, Screen, Title } from '../../../src/ui'
import { useVersion } from '../../../src/version'

export default function Closed() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [request, setRequest] = useState<RequestDetails | null>(null)
  const version = useVersion()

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
      {/* v6 (catalog row 6): the reject branch gets its own screen, `not-approved-why`. */}
      {version >= 6 && request?.result === 'not-approved' ? (
        <Button
          testID="closed-why"
          label="Why was it not approved?"
          onPress={() => router.push(`/requests/${id}/not-approved-why`)}
        />
      ) : null}
      <Button testID="closed-home" label="Go home" onPress={() => router.dismissTo('/home')} />
    </Screen>
  )
}
