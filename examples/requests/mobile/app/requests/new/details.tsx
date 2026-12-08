// new-details
import { router } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, Switch, Text, View } from 'react-native'
import { useSession } from '../../../src/session'
import { Button, Field, Screen, Title } from '../../../src/ui'
import { useVersion } from '../../../src/version'

export default function NewDetails() {
  const { draft, updateDraft } = useSession()
  const [details, setDetails] = useState(draft.details)
  const [error, setError] = useState<string | null>(null)
  const [urgent, setUrgent] = useState(false)
  const version = useVersion()

  function next() {
    if (details.trim().length < 20) {
      setError('Write at least 20 characters')
      return
    }
    updateDraft({ details: details.trim() })
    router.push('/requests/new/photos')
  }

  return (
    <Screen>
      <Title>Describe it</Title>
      <Field
        label="What happened?"
        testID="details-text"
        multiline
        value={details}
        onChangeText={setDetails}
        error={error}
        errorTestID="details-error"
      />
      {/* v4 (catalog row 4): a new "Urgent" switch. */}
      {version >= 4 ? (
        <View style={styles.row}>
          <Text>Urgent</Text>
          <Switch
            testID="details-urgent"
            accessibilityLabel="Urgent"
            value={urgent}
            onValueChange={setUrgent}
          />
        </View>
      ) : null}
      <Button testID="details-continue" label="Continue" onPress={next} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
})
