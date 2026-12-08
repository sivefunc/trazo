// appointment
import { useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { getRequest, type RequestDetails, when } from '../../../src/api'
import { Screen, Title } from '../../../src/ui'

export default function Appointment() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [request, setRequest] = useState<RequestDetails | null>(null)

  useFocusEffect(
    useCallback(() => {
      getRequest(id).then(setRequest, () => {})
    }, [id]),
  )

  return (
    <Screen>
      <Title>Your appointment</Title>
      <Text testID="appointment-date">
        {request?.appointmentAt ? when(request.appointmentAt) : ''}
      </Text>
      <Text testID="appointment-office">{request?.office?.name ?? ''}</Text>
      {/* A drawn placeholder, not a real map: no map service, nothing that changes between runs. */}
      <View testID="appointment-map" style={styles.map}>
        <View style={[styles.street, styles.across]} />
        <View style={[styles.street, styles.down]} />
        <View style={styles.pin} />
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  map: { height: 200, borderRadius: 8, backgroundColor: '#e5e7eb', overflow: 'hidden' },
  street: { position: 'absolute', backgroundColor: '#fff' },
  across: { left: 0, right: 0, top: 90, height: 20 },
  down: { top: 0, bottom: 0, left: '55%', width: 20 },
  pin: {
    position: 'absolute',
    top: 70,
    left: '45%',
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#dc2626',
  },
})
