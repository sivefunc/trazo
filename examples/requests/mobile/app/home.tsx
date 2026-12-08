// home
import { Redirect, router, useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { categoryNames, listRequests, type RequestSummary, useOffline } from '../src/api'
import { useSession } from '../src/session'
import { Button, Screen, Title } from '../src/ui'

export default function Home() {
  const { person, clearDraft } = useSession()
  const offline = useOffline()
  const [requests, setRequests] = useState<RequestSummary[] | null>(null)

  useFocusEffect(
    useCallback(() => {
      if (person) listRequests(person.personId).then(setRequests, () => {})
    }, [person]),
  )

  if (!person) return <Redirect href="/" />

  return (
    <Screen>
      {offline ? (
        <Text testID="home-offline" style={styles.offline}>
          You are offline
        </Text>
      ) : null}
      <Title testID="home-greeting">{`Hi, ${person.name}`}</Title>
      <Button
        testID="home-new-request"
        label="New request"
        onPress={() => {
          clearDraft()
          router.push('/requests/new/category')
        }}
      />
      <Button
        testID="home-my-requests"
        label="My requests"
        onPress={() => router.push('/requests')}
      />
      <Button testID="home-profile" label="Profile" onPress={() => router.push('/profile')} />
      {requests?.length === 0 ? <Text testID="home-empty">No requests yet</Text> : null}
      {requests?.map((r) => (
        <Pressable
          key={r.id}
          testID={`home-request-${r.id}`}
          style={styles.row}
          onPress={() => router.push(`/requests/${r.id}`)}
        >
          <Text>
            #{r.id} · {categoryNames[r.category]} · {r.label}
          </Text>
        </Pressable>
      ))}
    </Screen>
  )
}

const styles = StyleSheet.create({
  offline: { backgroundColor: '#fde68a', padding: 12, borderRadius: 8, color: '#78350f' },
  row: { padding: 14, borderWidth: 1, borderColor: '#ddd', borderRadius: 8 },
})
