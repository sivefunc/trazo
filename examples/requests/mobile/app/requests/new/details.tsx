// new-details
import { router } from 'expo-router'
import { useState } from 'react'
import { useSession } from '../../../src/session'
import { Button, Field, Screen, Title } from '../../../src/ui'

export default function NewDetails() {
  const { draft, updateDraft } = useSession()
  const [details, setDetails] = useState(draft.details)
  const [error, setError] = useState<string | null>(null)

  function next() {
    if (details.trim().length < 20) {
      setError('Write at least 20 characters')
      return
    }
    updateDraft({ details: details.trim() })
    router.push('/requests/new/photos')
  }

  return (
    <Screen>
      <Title>Describe it</Title>
      <Field
        label="What happened?"
        testID="details-text"
        multiline
        value={details}
        onChangeText={setDetails}
        error={error}
        errorTestID="details-error"
      />
      <Button testID="details-continue" label="Continue" onPress={next} />
    </Screen>
  )
}
