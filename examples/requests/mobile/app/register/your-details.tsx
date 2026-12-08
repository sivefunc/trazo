// your-details
import { router } from 'expo-router'
import { useState } from 'react'
import { useSession } from '../../src/session'
import { Button, Field, Screen, Title } from '../../src/ui'

export default function YourDetails() {
  return <NameForm title="Your details" />
}

/** The person's name; also the `about-you` screen from v5 on, with another title. */
export function NameForm({ title }: { title: string }) {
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
      <Title>{title}</Title>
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
