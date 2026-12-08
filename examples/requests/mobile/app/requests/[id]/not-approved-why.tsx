// not-approved-why: v6 (catalog row 6), the reason a request was not approved and what to do next.
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'
import { Text } from 'react-native'
import { getRequest, type RequestDetails } from '../../../src/api'
import { Button, Screen, Title } from '../../../src/ui'

export default function NotApprovedWhy() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [request, setRequest] = useState<RequestDetails | null>(null)

  useFocusEffect(
    useCallback(() => {
      getRequest(id).then(setRequest, () => {})
    }, [id]),
  )

  return (
    <Screen>
      <Title>Why it was not approved</Title>
      {request?.reasonCategory ? <Text testID="why-category">{request.reasonCategory}</Text> : null}
      {request?.reason ? <Text testID="why-reason">{request.reason}</Text> : null}
      <Text>You can send a new request with more details at any time.</Text>
      <Button testID="why-home" label="Go home" onPress={() => router.dismissTo('/home')} />
    </Screen>
  )
}
