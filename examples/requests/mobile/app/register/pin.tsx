// pin
import { router } from 'expo-router'
import { useState } from 'react'
import { useSession } from '../../src/session'
import { Button, Field, Screen, Title } from '../../src/ui'

export default function Pin() {
  const { updateRegistration } = useSession()
  const [pin, setPin] = useState('')

  function next() {
    updateRegistration({ pin })
    router.push('/register/pin-confirm')
  }

  return (
    <Screen>
      <Title>Choose a PIN</Title>
      {/* A PIN is a plain number field, never a password field (see AGENTS.md). */}
      <Field
        label="PIN, 4 digits"
        testID="pin-input"
        keyboardType="number-pad"
        maxLength={4}
        value={pin}
        onChangeText={setPin}
      />
      <Button testID="pin-continue" label="Continue" disabled={pin.length < 4} onPress={next} />
    </Screen>
  )
}
