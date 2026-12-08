// email: v7 (catalog row 7) splits `contact` into `phone` and this screen.
import { router } from 'expo-router'
import { useState } from 'react'
import { useSession } from '../../src/session'
import { Button, Field, Screen, Title } from '../../src/ui'

export default function Email() {
  const { registration, updateRegistration } = useSession()
  const [email, setEmail] = useState(registration.email)
  const [error, setError] = useState<string | null>(null)

  function next() {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('Check the email')
      return
    }
    updateRegistration({ email: email.trim() })
    router.push('/register/pin')
  }

  return (
    <Screen>
      <Title>Email</Title>
      <Field
        label="Email"
        testID="contact-email"
        keyboardType="email-address"
        autoCapitalize="none"
        value={email}
        onChangeText={setEmail}
        error={error}
        errorTestID="contact-error"
      />
      <Button testID="email-continue" label="Continue" onPress={next} />
    </Screen>
  )
}
