// choose-location: the partner offices staff picked, each with its appointment time.
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'
import { Text } from 'react-native'
import { chooseOffice, getRequest, type RequestDetails, when } from '../../../src/api'
import { Button, Screen, Title } from '../../../src/ui'

export default function ChooseLocation() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [offices, setOffices] = useState<RequestDetails['offices']>([])
  const [picked, setPicked] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useFocusEffect(
    useCallback(() => {
      getRequest(id).then(
        (r) => setOffices(r.offices ?? []),
        () => {},
      )
    }, [id]),
  )

  async function next() {
    if (!picked) return
    try {
      await chooseOffice(id, picked)
      router.replace(`/requests/${id}/appointment`)
    } catch {
      setError('Could not save the office')
    }
  }

  return (
    <Screen>
      <Title>Where do you want to meet?</Title>
      {offices?.map((office) => (
        <Button
          key={office.id}
          testID={`location-${office.id}`}
          label={`${office.name}, ${when(office.at)}`}
          selected={picked === office.id}
          onPress={() => setPicked(office.id)}
        />
      ))}
      {error ? <Text>{error}</Text> : null}
      <Button testID="location-continue" label="Continue" disabled={!picked} onPress={next} />
    </Screen>
  )
}
