// pin-confirm: the account is created here, with one call.
import { router } from 'expo-router'
import { useState } from 'react'
import { register } from '../../src/api'
import { useSession } from '../../src/session'
import { Button, Field, Screen, Title } from '../../src/ui'

export default function PinConfirm() {
  const { registration, setPerson } = useSession()
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (pin !== registration.pin) {
      setError('The PINs do not match')
      return
    }
    try {
      const person = await register(registration)
      setPerson({ personId: person.id, name: person.name })
      router.push('/register/tutorial')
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
