// new-review
import { Redirect, router } from 'expo-router'
import { useState } from 'react'
import { Text } from 'react-native'
import { categoryNames, sendRequest } from '../../../src/api'
import { useSession } from '../../../src/session'
import { Button, Screen, Title } from '../../../src/ui'
import { useVersion } from '../../../src/version'

export default function NewReview() {
  const { person, draft, clearDraft } = useSession()
  const [error, setError] = useState<string | null>(null)
  const version = useVersion()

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

  const photos = (
    <Text testID="review-photos">
      {draft.photos.length === 1 ? '1 photo' : `${draft.photos.length} photos`}
    </Text>
  )

  return (
    <Screen>
      <Title>Check and send</Title>
      {/* v4 (catalog row 4): the photos line moves above the category. */}
      {version >= 4 ? photos : null}
      <Text testID="review-category">{categoryNames[draft.category]}</Text>
      <Text testID="review-details">{draft.details}</Text>
      {version >= 4 ? null : photos}
      {error ? <Text>{error}</Text> : null}
      {/* v3 (catalog row 3): "Send" becomes "Send request", and the button turns green. */}
      <Button
        testID="review-send"
        label={version >= 3 ? 'Send request' : 'Send'}
        {...(version >= 3 ? { color: '#15803d' } : {})}
        onPress={send}
      />
    </Screen>
  )
}
