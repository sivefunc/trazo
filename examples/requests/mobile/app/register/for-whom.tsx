// for-whom
import { router } from 'expo-router'
import { useSession } from '../../src/session'
import { Button, Screen, Title } from '../../src/ui'

export default function ForWhom() {
  const { updateRegistration } = useSession()

  function pick(forWhom: 'me' | 'other') {
    updateRegistration({ forWhom })
    router.push('/register/your-details')
  }

  return (
    <Screen>
      <Title>Who is the request for?</Title>
      <Button testID="for-whom-me" label="For me" onPress={() => pick('me')} />
      <Button testID="for-whom-other" label="For someone else" onPress={() => pick('other')} />
    </Screen>
  )
}
