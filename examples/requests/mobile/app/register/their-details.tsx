// their-details (only "For someone else")
import { router } from 'expo-router'
import { useState } from 'react'
import { useSession } from '../../src/session'
import { Button, Field, Screen, Title } from '../../src/ui'

export default function TheirDetails() {
  const { registration, updateRegistration } = useSession()
  const [name, setName] = useState(registration.otherName ?? '')

  function next() {
    updateRegistration({ otherName: name.trim() })
    router.push('/register/id-document')
  }

  return (
    <Screen>
      <Title>Their details</Title>
      <Field
        label="Their full name"
        testID="their-name"
        autoCapitalize="words"
        value={name}
        onChangeText={setName}
      />
      <Button testID="their-continue" label="Continue" onPress={next} />
    </Screen>
  )
}
