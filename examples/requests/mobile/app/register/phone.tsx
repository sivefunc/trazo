// phone: v7 (catalog row 7) splits `contact` into this screen and `email`.
import { router } from 'expo-router'
import { useState } from 'react'
import { useSession } from '../../src/session'
import { Button, Field, Screen, Title } from '../../src/ui'

export default function Phone() {
  const { registration, updateRegistration } = useSession()
  const [phone, setPhone] = useState(registration.phone)

  function next() {
    updateRegistration({ phone: phone.trim() })
    router.push('/register/email')
  }

  return (
    <Screen>
      <Title>Phone</Title>
      <Field
        label="Phone"
        testID="contact-phone"
        keyboardType="phone-pad"
        value={phone}
        onChangeText={setPhone}
      />
      <Button testID="phone-continue" label="Continue" onPress={next} />
    </Screen>
  )
}
