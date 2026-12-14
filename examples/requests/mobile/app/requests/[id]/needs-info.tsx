// needs-info: answers to the questions staff picked in the back office, and a document to back
// them, if the person has one.
import { getDocumentAsync } from 'expo-document-picker'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'
import { Text, View } from 'react-native'
import { getRequest, sendAnswers } from '../../../src/api'
import { useFileDrop } from '../../../src/drop'
import { Button, Field, Screen, Title } from '../../../src/ui'

export default function NeedsInfo() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [questions, setQuestions] = useState<string[]>([])
  const [answers, setAnswers] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [attached, setAttached] = useState<string | null>(null)

  // The system Files picker on iOS and Android; a file input on the web build. The sample keeps
  // the document's type on the screen only: it sends nothing.
  async function attach() {
    const result = await getDocumentAsync()
    const picked = result.assets?.[0]
    if (!result.canceled && picked) setAttached(picked.mimeType ?? 'a file')
  }

  const dropHere = useFileDrop((file) => setAttached(file.type || 'a file'))

  useFocusEffect(
    useCallback(() => {
      getRequest(id).then(
        (r) => setQuestions(r.questions ?? []),
        () => {},
      )
    }, [id]),
  )

  async function send() {
    try {
      await sendAnswers(
        id,
        questions.map((_, i) => answers[i] ?? ''),
      )
      router.dismissTo(`/requests/${id}`)
    } catch {
      setError('Could not send the answers')
    }
  }

  return (
    <Screen>
      <Title>We need two more details</Title>
      {questions.map((question, i) => (
        <Field
          key={question}
          label={question}
          testID={`needs-info-answer-${i + 1}`}
          multiline
          value={answers[i] ?? ''}
          onChangeText={(text) => {
            const next = [...answers]
            next[i] = text
            setAnswers(next)
          }}
        />
      ))}
      {attached ? <Text testID="needs-info-document">Attached: {attached}</Text> : null}
      <View ref={dropHere}>
        <Button testID="needs-info-attach" label="Attach a document" onPress={attach} />
      </View>
      {error ? <Text>{error}</Text> : null}
      <Button testID="needs-info-send" label="Send" onPress={send} />
    </Screen>
  )
}
