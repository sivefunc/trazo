// request: the status, its timeline, and the person's next step. Refreshes on focus and every
// 3 seconds.
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'
import { Platform, StyleSheet, Text, View } from 'react-native'
import { categoryNames, getRequest, type RequestDetails, type Status, when } from '../../../src/api'
import { Button, Screen, Title } from '../../../src/ui'
import { useVersion } from '../../../src/version'

/** What the person does next, by status. */
const nextStep: Partial<Record<Status, { label: string; screen: string }>> = {
  'needs-info': { label: 'Answer the questions', screen: 'needs-info' },
  approved: { label: 'Choose where to meet', screen: 'choose-location' },
  scheduled: { label: 'See your appointment', screen: 'appointment' },
  attended: { label: 'Did you attend?', screen: 'attended' },
  closed: { label: 'See the result', screen: 'closed' },
}

export default function Request() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [request, setRequest] = useState<RequestDetails | null>(null)

  useFocusEffect(
    useCallback(() => {
      const load = () => getRequest(id).then(setRequest, () => {})
      load()
      const timer = setInterval(load, 3000)
      return () => clearInterval(timer)
    }, [id]),
  )

  const next = request ? nextStep[request.status] : undefined
  const version = useVersion()
  const title = <Title>{`Request #${id}`}</Title>

  return (
    <Screen>
      {/* v8 (catalog row 8), iOS only: the title gets the height of one normal-size line, so large
          text is cut. */}
      {Platform.OS === 'ios' && version >= 8 ? <View style={styles.clip}>{title}</View> : title}
      {request ? (
        <>
          <Text>
            {categoryNames[request.category]} · {request.details}
          </Text>
          <Text testID="request-status">{request.label}</Text>
          <View testID="request-timeline">
            {request.timeline.map((t, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the timeline only grows
              <Text key={i}>
                {t.label} · {when(t.at)}
              </Text>
            ))}
          </View>
          {next ? (
            <Button
              testID="request-next"
              label={next.label}
              onPress={() => router.push(`/requests/${id}/${next.screen}`)}
            />
          ) : null}
          <Button
            testID="request-chat"
            label="Messages"
            onPress={() => router.push(`/requests/${id}/chat`)}
          />
        </>
      ) : (
        <Text testID="request-loading">Loading…</Text>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  clip: { height: 34, overflow: 'hidden' },
})
