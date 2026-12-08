// rating
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { rate } from '../../../src/api'
import { Button, Screen, Title } from '../../../src/ui'

export default function Rating() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [stars, setStars] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function send() {
    if (!stars) return
    try {
      await rate(id, stars)
      router.replace(`/requests/${id}/closed`)
    } catch {
      setError('Could not send the rating')
    }
  }

  return (
    <Screen>
      <Title>How did it go?</Title>
      <View style={styles.stars}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Button
            key={n}
            testID={`rating-${n}`}
            label={String(n)}
            selected={stars === n}
            onPress={() => setStars(n)}
          />
        ))}
      </View>
      {error ? <Text>{error}</Text> : null}
      <Button testID="rating-send" label="Send" disabled={!stars} onPress={send} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  stars: { flexDirection: 'row', gap: 8 },
})
