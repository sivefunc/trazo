// chat: refreshes on focus and every 3 seconds.
import { useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'
import { StyleSheet, Text } from 'react-native'
import { getMessages, type Message, sendMessage, when } from '../../../src/api'
import { Button, Field, Screen, Title } from '../../../src/ui'
import { useVersion } from '../../../src/version'

const senders = { staff: 'Staff', person: 'You', system: '' }

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [messages, setMessages] = useState<Message[]>([])
  const [text, setText] = useState('')
  const [updated, setUpdated] = useState('')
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
      {messages.map((m, i) => (
        <Text
          // biome-ignore lint/suspicious/noArrayIndexKey: messages only grow
          key={i}
          testID={`chat-message-${i + 1}`}
          style={m.from === 'system' ? styles.system : m.from === 'person' ? styles.mine : null}
        >
          {m.from === 'system' ? m.text : `${senders[m.from]}: ${m.text}`} · {when(m.at)}
        </Text>
      ))}
      <Field label="Message" testID="chat-input" value={text} onChangeText={setText} />
      <Button testID="chat-send" label="Send" onPress={send} />
    </Screen>
  )
}

const pad = (n: number) => String(n).padStart(2, '0')

const styles = StyleSheet.create({
  updated: { color: '#666' },
  system: { color: '#666', fontStyle: 'italic' },
  mine: { alignSelf: 'flex-end' },
})
