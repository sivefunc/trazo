// profile
import { Redirect, router } from 'expo-router'
import { StyleSheet, Switch, Text, View } from 'react-native'
import { useSession } from '../src/session'
import { useLargeText } from '../src/text'
import { Button, Screen, Title } from '../src/ui'

export default function Profile() {
  const { person, setPerson } = useSession()
  const { large, setLarge } = useLargeText()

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
      </View>
      <View style={styles.row}>
        <Text>Language</Text>
        <Text testID="profile-language">English</Text>
      </View>
      <Button testID="profile-logout" label="Log out" onPress={logOut} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
})
