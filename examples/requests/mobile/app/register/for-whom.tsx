// for-whom
import { router } from 'expo-router'
import { useSession } from '../../src/session'
import { Button, Screen, Title } from '../../src/ui'
import { useVersion } from '../../src/version'

export default function ForWhom() {
  const { updateRegistration } = useSession()
  const version = useVersion()

  function pick(forWhom: 'me' | 'other') {
    updateRegistration({ forWhom })
    // v5 (catalog row 5): `your-details` is renamed `about-you`, with the same field.
    router.push(version >= 5 ? '/register/about-you' : '/register/your-details')
  }

  return (
    <Screen>
      <Title>Who is the request for?</Title>
      <Button testID="for-whom-me" label="For me" onPress={() => pick('me')} />
      <Button testID="for-whom-other" label="For someone else" onPress={() => pick('other')} />
    </Screen>
  )
}
