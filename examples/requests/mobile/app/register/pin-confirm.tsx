// pin-confirm: the account is created here, with one call.
import { router } from 'expo-router'
import { useState } from 'react'
import { register } from '../../src/api'
import { useSession } from '../../src/session'
import { Button, Field, Screen, Title } from '../../src/ui'
import { useVersion } from '../../src/version'

export default function PinConfirm() {
  const { person, registration, setPerson } = useSession()
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const version = useVersion()
  // v6 (catalog row 6): the tutorial is gone; the survey comes next.
  const next = version >= 6 ? '/register/survey' : '/register/tutorial'

  async function submit() {
    // Back from the tutorial lands here again: the account already exists, so do not create a second one.
    if (person) {
      router.push(next)
      return
    }
    if (pin !== registration.pin) {
      setError('The PINs do not match')
      return
    }
    try {
      const created = await register(registration)
      setPerson({ personId: created.id, name: created.name })
      router.push(next)
    } catch {
      setError('Could not create the account')
    }
  }

  return (
    <Screen>
      <Title>Repeat your PIN</Title>
      <Field
        label="PIN"
        testID="pin-confirm-input"
        keyboardType="number-pad"
        maxLength={4}
        value={pin}
        onChangeText={setPin}
        error={error}
        errorTestID="pin-confirm-error"
      />
      <Button testID="pin-confirm-submit" label="Create account" onPress={submit} />
    </Screen>
  )
}
