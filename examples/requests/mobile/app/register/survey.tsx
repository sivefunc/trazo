// survey: two optional questions. The account already exists (pin-confirm created it) and the
// API has no call for the answers, so they are not sent: "Send" and "Skip" both go home.
import { router } from 'expo-router'
import { useState } from 'react'
import { Text } from 'react-native'
import { Button, Screen, Title } from '../../src/ui'

const sources = [
  { id: 'friend', label: 'From a friend' },
  { id: 'office', label: 'At an office' },
  { id: 'online', label: 'Online' },
]

function goHome() {
  if (router.canDismiss()) router.dismissAll()
  router.replace('/home')
}

export default function Survey() {
  const [source, setSource] = useState<string | null>(null)
  const [firstTime, setFirstTime] = useState<'yes' | 'no' | null>(null)

  return (
    <Screen>
      <Title>Two quick questions</Title>
      <Text>How did you hear about us?</Text>
      {sources.map((s) => (
        <Button
          key={s.id}
          testID={`survey-q1-${s.id}`}
          label={s.label}
          selected={source === s.id}
          onPress={() => setSource(s.id)}
        />
      ))}
      <Text>Is this the first time you ask for help?</Text>
      <Button
        testID="survey-q2-yes"
        label="Yes"
        selected={firstTime === 'yes'}
        onPress={() => setFirstTime('yes')}
      />
      <Button
        testID="survey-q2-no"
        label="No"
        selected={firstTime === 'no'}
        onPress={() => setFirstTime('no')}
      />
      <Button testID="survey-send" label="Send" onPress={goHome} />
      <Button testID="survey-skip" label="Skip" onPress={goHome} />
    </Screen>
  )
}
