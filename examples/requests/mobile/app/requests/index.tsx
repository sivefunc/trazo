// my-requests: refreshes on focus and every 3 seconds, so a change made in the back office shows
// up while the screen is open. Holding a row opens its menu (`longPress` in a flow).
import { Redirect, router, useFocusEffect } from 'expo-router'
import { Fragment, useCallback, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { categoryNames, listRequests, type RequestSummary } from '../../src/api'
import { useSession } from '../../src/session'
import { Button, Screen, Title } from '../../src/ui'

type Filter = 'open' | 'closed' | 'all'
const filters: { id: Filter; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'closed', label: 'Closed' },
  { id: 'all', label: 'All' },
]

export default function MyRequests() {
  const { person } = useSession()
  const [requests, setRequests] = useState<RequestSummary[] | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [menu, setMenu] = useState<number | null>(null) // the row whose menu is open
  const [archived, setArchived] = useState<number[]>([]) // hidden from the list until it is left

  useFocusEffect(
    useCallback(() => {
      if (!person) return
      const load = () => listRequests(person.personId).then(setRequests, () => {})
      load()
      const timer = setInterval(load, 3000)
      return () => clearInterval(timer)
    }, [person]),
  )

  if (!person) return <Redirect href="/" />

  const shown = (requests ?? []).filter(
    (r) =>
      !archived.includes(r.id) &&
      (filter === 'all' || (filter === 'closed') === (r.status === 'closed')),
  )

  return (
    <Screen>
      <Title>My requests</Title>
      <View style={styles.filters}>
        {filters.map((f) => (
          <Button
            key={f.id}
            testID={`requests-filter-${f.id}`}
            label={f.label}
            selected={filter === f.id}
            onPress={() => setFilter(f.id)}
          />
        ))}
      </View>
      {requests && shown.length === 0 ? (
        <Text testID="requests-empty">No requests here</Text>
      ) : null}
      {shown.map((r) => (
        <Fragment key={r.id}>
          {/* The status is a sibling of the row, not inside it, so its text stays its own element. */}
          <View style={styles.row}>
            <Pressable
              testID={`request-row-${r.id}`}
              style={styles.rowButton}
              onPress={() => router.push(`/requests/${r.id}`)}
              onLongPress={() => setMenu(r.id)}
            >
              <Text>
                #{r.id} · {categoryNames[r.category]}
              </Text>
            </Pressable>
            <Text testID={`request-status-${r.id}`} style={styles.status}>
              {r.label}
            </Text>
          </View>
          {menu === r.id ? (
            <View style={styles.menu}>
              <Button
                testID="request-menu-chat"
                label="Open messages"
                onPress={() => {
                  setMenu(null)
                  router.push(`/requests/${r.id}/chat`)
                }}
              />
              <HoldButton
                testID="request-menu-archive"
                label="Hold to archive"
                onHeld={() => setArchived((a) => [...a, r.id])}
              />
              <Button testID="request-menu-close" label="Close" onPress={() => setMenu(null)} />
            </View>
          ) : null}
        </Fragment>
      ))}
    </Screen>
  )
}

/** Acts when it was held for 2 seconds and let go: a tap by mistake does nothing. */
function HoldButton(props: { testID: string; label: string; onHeld: () => void }) {
  const since = useRef(0)
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      style={styles.hold}
      onPressIn={() => {
        since.current = Date.now()
      }}
      onPressOut={() => {
        if (Date.now() - since.current >= 2000) props.onHeld()
      }}
    >
      <Text>{props.label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  filters: { flexDirection: 'row', gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
  },
  rowButton: { flex: 1, padding: 14 },
  status: { padding: 14, fontWeight: '600' },
  menu: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hold: { borderWidth: 1, borderColor: '#bbb', borderRadius: 8, padding: 14 },
})
