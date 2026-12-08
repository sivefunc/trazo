// chat: refreshes on focus and every 3 seconds.
import { useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'
import { StyleSheet, Text } from 'react-native'
import { getMessages, type Message, sendMessage, when } from '../../../src/api'
import { Button, Field, Screen, Title } from '../../../src/ui'

const senders = { staff: 'Staff', person: 'You', system: '' }

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [messages, setMessages] = useState<Message[]>([])
  const [text, setText] = useState('')

  const load = useCallback(() => getMessages(id).then(setMessages, () => {}), [id])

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

const styles = StyleSheet.create({
  system: { color: '#666', fontStyle: 'italic' },
  mine: { alignSelf: 'flex-end' },
})
