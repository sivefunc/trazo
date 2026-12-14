// profile
import { Redirect, router } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, Switch, Text, View } from 'react-native'
import { hasNotifications, turnOnNotifications } from '../src/notifications'
import { useSession } from '../src/session'
import { useLargeText } from '../src/text'
import { Button, Screen, Title } from '../src/ui'

export default function Profile() {
  const { person, setPerson } = useSession()
  const { large, setLarge } = useLargeText()
  const [notifications, setNotifications] = useState<string | null>(null)

  if (!person) return <Redirect href="/" />

  function logOut() {
    setPerson(null)
    if (router.canDismiss()) router.dismissAll()
    router.replace('/')
  }

  return (
    <Screen>
      <Title>Profile</Title>
      <Text>{person.name}</Text>
      <View style={styles.row}>
        <Text>Large text</Text>
        <Switch
          testID="profile-large-text"
          accessibilityLabel="Large text"
          value={large}
          onValueChange={setLarge}
        />
        {/* Shown so a flow can check the switch is on: the tree has no switch state. */}
        <Text testID="profile-large-text-state">{large ? 'On' : 'Off'}</Text>
      </View>
      <View style={styles.row}>
        <Text>Language</Text>
        <Text testID="profile-language">English</Text>
      </View>
      {hasNotifications ? (
        <Button
          testID="profile-notifications"
          label="Turn on notifications"
          onPress={async () => setNotifications((await turnOnNotifications()) ? 'on' : 'off')}
        />
      ) : null}
      {notifications ? (
        <Text testID="profile-notifications-state">Notifications are {notifications}</Text>
      ) : null}
      <Button testID="profile-logout" label="Log out" onPress={logOut} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
})
