// needs-info: answers to the questions staff picked in the back office.
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'
import { Text } from 'react-native'
import { getRequest, sendAnswers } from '../../../src/api'
import { Button, Field, Screen, Title } from '../../../src/ui'

export default function NeedsInfo() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [questions, setQuestions] = useState<string[]>([])
  const [answers, setAnswers] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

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
      {error ? <Text>{error}</Text> : null}
      <Button testID="needs-info-send" label="Send" onPress={send} />
    </Screen>
  )
}
