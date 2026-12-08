// login
import { router } from 'expo-router'
import { useState } from 'react'
import { ApiError, login } from '../src/api'
import { useSession } from '../src/session'
import { Button, Field, Screen, Title } from '../src/ui'

export default function Login() {
  const { setPerson } = useSession()
  const [name, setName] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    try {
      const person = await login(name.trim(), pin)
      setPerson({ personId: person.id, name: person.name })
      if (router.canDismiss()) router.dismissAll()
      router.replace('/home')
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? 'Wrong name or PIN' : 'Could not log in')
    }
  }

  return (
    <Screen>
      <Title>Welcome back</Title>
      <Field label="Name" testID="login-name" value={name} onChangeText={setName} />
      {/* A PIN is a plain number field, never a password field (see AGENTS.md). */}
      <Field
        label="PIN"
        testID="login-pin"
        keyboardType="number-pad"
        value={pin}
        onChangeText={setPin}
        error={error}
        errorTestID="login-error"
      />
      <Button testID="login-submit" label="Log in" onPress={submit} />
    </Screen>
  )
}
