// contact
import { router } from 'expo-router'
import { useState } from 'react'
import { useSession } from '../../src/session'
import { Button, Field, Screen, Title } from '../../src/ui'

export default function Contact() {
  const { registration, updateRegistration } = useSession()
  const [phone, setPhone] = useState(registration.phone)
  const [email, setEmail] = useState(registration.email)
  const [error, setError] = useState<string | null>(null)

  function next() {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('Check the email')
      return
    }
    updateRegistration({ phone: phone.trim(), email: email.trim() })
    router.push('/register/pin')
  }

  return (
    <Screen>
      <Title>Phone and email</Title>
      <Field
        label="Phone"
        testID="contact-phone"
        keyboardType="phone-pad"
        value={phone}
        onChangeText={setPhone}
      />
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
      <Button testID="contact-continue" label="Continue" onPress={next} />
    </Screen>
  )
}
