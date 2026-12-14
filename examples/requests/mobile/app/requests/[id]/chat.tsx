// chat: refreshes on focus and every 3 seconds. Swiping a staff message to the right marks it read
// (`swipe: { on, direction: right }` in a flow).
import { useFocusEffect, useLocalSearchParams } from 'expo-router'
import { type ReactNode, useCallback, useRef, useState } from 'react'
import { PanResponder, StyleSheet, Text, View } from 'react-native'
import { getMessages, type Message, sendMessage, when } from '../../../src/api'
import { Button, Field, Screen, Title } from '../../../src/ui'
import { useVersion } from '../../../src/version'

const senders = { staff: 'Staff', person: 'You', system: '' }

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [messages, setMessages] = useState<Message[]>([])
  const [text, setText] = useState('')
  const [updated, setUpdated] = useState('')
  const [read, setRead] = useState<number[]>([]) // the staff messages swiped, by index
  const version = useVersion()

  const load = useCallback(
    () =>
      getMessages(id).then(
        (list) => {
          setMessages(list)
          // The machine's clock, not the test clock: different on every run (masked in the flows).
          const t = new Date()
          setUpdated(`${pad(t.getHours())}:${pad(t.getMinutes())}`)
        },
        () => {},
      ),
    [id],
  )

  useFocusEffect(
    useCallback(() => {
      load()
      const timer = setInterval(load, 3000)
      return () => clearInterval(timer)
    }, [load]),
  )

  async function send() {
    if (!text.trim()) return
    try {
      await sendMessage(id, text.trim())
      setText('')
      load()
    } catch {
      // Offline: the text stays in the field, and the home screen shows the banner.
    }
  }

  return (
    <Screen>
      <Title>Messages</Title>
      {/* v4 (catalog row 4): when the list was last loaded, by the machine's clock. */}
      {version >= 4 && updated ? (
        <Text testID="chat-updated" style={styles.updated}>{`Updated ${updated}`}</Text>
      ) : null}
      {messages.map((m, i) =>
        m.from === 'staff' ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: messages only grow
          <SwipeRight key={i} onSwipe={() => setRead((r) => (r.includes(i) ? r : [...r, i]))}>
            <Line message={m} n={i + 1} />
            {read.includes(i) ? (
              <Text testID={`chat-read-${i + 1}`} style={styles.read}>
                Marked as read
              </Text>
            ) : null}
          </SwipeRight>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: messages only grow
          <Line key={i} message={m} n={i + 1} />
        ),
      )}
      <Field label="Message" testID="chat-input" value={text} onChangeText={setText} />
      <Button testID="chat-send" label="Send" onPress={send} />
    </Screen>
  )
}

function Line({ message: m, n }: { message: Message; n: number }) {
  return (
    <Text
      testID={`chat-message-${n}`}
      selectable={false} // in a browser, a drag that selects the text would end the swipe
      style={m.from === 'system' ? styles.system : m.from === 'person' ? styles.mine : null}
    >
      {m.from === 'system' ? m.text : `${senders[m.from]}: ${m.text}`} · {when(m.at)}
    </Text>
  )
}

/**
 * A row that calls `onSwipe` when a finger (or the mouse, on the web) moves it right by 64 points
 * or more. A move mostly sideways claims the gesture; an up or down move stays the page's scroll.
 */
function SwipeRight({ onSwipe, children }: { onSwipe: () => void; children: ReactNode }) {
  const latest = useRef(onSwipe)
  latest.current = onSwipe
  // Made once: a responder made again on each render would lose a swipe under way.
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => g.dx > 20 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderRelease: (_e, g) => {
        if (g.dx >= 64) latest.current()
      },
    }),
  ).current
  return <View {...pan.panHandlers}>{children}</View>
}

const pad = (n: number) => String(n).padStart(2, '0')

const styles = StyleSheet.create({
  updated: { color: '#666' },
  system: { color: '#666', fontStyle: 'italic' },
  mine: { alignSelf: 'flex-end' },
  read: { color: '#666', fontSize: 12 },
})
