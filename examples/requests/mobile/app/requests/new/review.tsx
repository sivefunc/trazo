// new-review
import { Redirect, router } from 'expo-router'
import { useState } from 'react'
import { Text } from 'react-native'
import { categoryNames, sendRequest } from '../../../src/api'
import { useSession } from '../../../src/session'
import { Button, Screen, Title } from '../../../src/ui'

export default function NewReview() {
  const { person, draft, clearDraft } = useSession()
  const [error, setError] = useState<string | null>(null)

  if (!person) return <Redirect href="/" />

  async function send() {
    if (!person) return
    try {
      const sent = await sendRequest(person.personId, draft.category, draft.details, draft.photos)
      clearDraft()
      // The stack becomes home, then "Request sent": back from it goes home, not to the form.
      router.dismissTo('/home')
      router.push(`/requests/${sent.id}/sent`)
    } catch {
      setError('Could not send the request')
    }
  }

  return (
    <Screen>
      <Title>Check and send</Title>
      <Text testID="review-category">{categoryNames[draft.category]}</Text>
      <Text testID="review-details">{draft.details}</Text>
      <Text testID="review-photos">
        {draft.photos.length === 1 ? '1 photo' : `${draft.photos.length} photos`}
      </Text>
      {error ? <Text>{error}</Text> : null}
      <Button testID="review-send" label="Send" onPress={send} />
    </Screen>
  )
}
