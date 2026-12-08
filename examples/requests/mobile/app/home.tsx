// home
import { Redirect, router, useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { categoryNames, listRequests, type RequestSummary, useOffline } from '../src/api'
import { useSession } from '../src/session'
import { Button, Screen, Title } from '../src/ui'
import { useVersion } from '../src/version'

export default function Home() {
  const { person, clearDraft } = useSession()
  const offline = useOffline()
  const [requests, setRequests] = useState<RequestSummary[] | null>(null)
  const version = useVersion()
  const { width } = useWindowDimensions()

  useFocusEffect(
    useCallback(() => {
      if (person) listRequests(person.personId).then(setRequests, () => {})
    }, [person]),
  )

  if (!person) return <Redirect href="/" />

  const list = (
    <>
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
    </>
  )
  const actions = (
    <>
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
    </>
  )

  // v8 (catalog row 8): on the web build at 1024 px and wider, the requests sit in a second pane.
  if (Platform.OS === 'web' && version >= 8 && width >= 1024)
    return (
      <Screen>
        {offline ? (
          <Text testID="home-offline" style={styles.offline}>
            You are offline
          </Text>
        ) : null}
        <View style={styles.panes}>
          <View style={styles.pane}>{actions}</View>
          <View style={styles.pane} testID="home-requests-pane">
            <Title>My requests</Title>
            {list}
          </View>
        </View>
      </Screen>
    )

  return (
    <Screen>
      {offline ? (
        <Text testID="home-offline" style={styles.offline}>
          You are offline
        </Text>
      ) : null}
      {actions}
      {list}
    </Screen>
  )
}

const styles = StyleSheet.create({
  offline: { backgroundColor: '#fde68a', padding: 12, borderRadius: 8, color: '#78350f' },
  row: { padding: 14, borderWidth: 1, borderColor: '#ddd', borderRadius: 8 },
  panes: { flexDirection: 'row', gap: 32, alignItems: 'flex-start' },
  pane: { flex: 1, gap: 16 },
})
