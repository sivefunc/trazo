// choose-location: the partner offices staff picked, each with its appointment time.
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'
import { Dimensions, Platform, StyleSheet, Text, View } from 'react-native'
import { chooseOffice, getRequest, type RequestDetails, when } from '../../../src/api'
import { Button, Screen, Title } from '../../../src/ui'
import { useVersion } from '../../../src/version'

export default function ChooseLocation() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [offices, setOffices] = useState<RequestDetails['offices']>([])
  const [picked, setPicked] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const version = useVersion()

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

  const list = offices?.map((office) => (
    <Button
      key={office.id}
      testID={`location-${office.id}`}
      label={`${office.name}, ${when(office.at)}`}
      selected={picked === office.id}
      onPress={() => setPicked(office.id)}
    />
  ))
  const rest = (
    <>
      {error ? <Text>{error}</Text> : null}
      <Button testID="location-continue" label="Continue" disabled={!picked} onPress={next} />
    </>
  )

  // v7 (catalog row 7), Android only: the screen stops scrolling and the office list gets a fixed
  // height of one screen, made for the long office name. "Continue" ends up below the bottom edge.
  if (Platform.OS === 'android' && version >= 7)
    return (
      <View style={styles.fixed}>
        <Title>Where do you want to meet?</Title>
        <View style={{ height: Dimensions.get('window').height }}>{list}</View>
        {rest}
      </View>
    )

  return (
    <Screen>
      <Title>Where do you want to meet?</Title>
      {list}
      {rest}
    </Screen>
  )
}

const styles = StyleSheet.create({
  fixed: { flex: 1, padding: 24, gap: 16, backgroundColor: '#fff', overflow: 'hidden' },
})
