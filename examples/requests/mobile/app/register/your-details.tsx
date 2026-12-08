// your-details
import { router } from 'expo-router'
import { useState } from 'react'
import { useSession } from '../../src/session'
import { Button, Field, Screen, Title } from '../../src/ui'

export default function YourDetails() {
  const { registration, updateRegistration } = useSession()
  const [name, setName] = useState(registration.name)
  const [error, setError] = useState<string | null>(null)

  function next() {
    if (!name.trim()) {
      setError('Write your full name')
      return
    }
    updateRegistration({ name: name.trim() })
    // "For someone else" adds one screen for that person's name.
    router.push(
      registration.forWhom === 'other' ? '/register/their-details' : '/register/id-document',
    )
  }

  return (
    <Screen>
      <Title>Your details</Title>
      <Field
        label="Full name"
        testID="your-name"
        autoCapitalize="words"
        value={name}
        onChangeText={setName}
        error={error}
        errorTestID="your-error"
      />
      <Button testID="your-continue" label="Continue" onPress={next} />
    </Screen>
  )
}
