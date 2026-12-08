// id-document
import { launchImageLibraryAsync } from 'expo-image-picker'
import { router } from 'expo-router'
import { useState } from 'react'
import { Text } from 'react-native'
import { useSession } from '../../src/session'
import { Button, Field, Screen, Title } from '../../src/ui'
import { useVersion } from '../../src/version'

export default function IdDocument() {
  const { registration, updateRegistration } = useSession()
  const [idNumber, setIdNumber] = useState(registration.idNumber)
  const [photo, setPhoto] = useState(registration.idPhoto)
  const version = useVersion()

  // The native photo library on iOS and Android; a file input on the web build.
  async function addPhoto() {
    const result = await launchImageLibraryAsync({ base64: true, quality: 0.3 })
    const picked = result.assets?.[0]?.base64
    if (!result.canceled && picked) setPhoto(picked)
  }

  function next() {
    updateRegistration({ idNumber: idNumber.trim(), ...(photo ? { idPhoto: photo } : {}) })
    // v7 (catalog row 7): `contact` is split into `phone` and `email`.
    router.push(version >= 7 ? '/register/phone' : '/register/contact')
  }

  return (
    <Screen>
      <Title>Identification</Title>
      <Field label="ID number" testID="id-number" value={idNumber} onChangeText={setIdNumber} />
      <Button testID="id-add-photo" label="Add a photo of the document" onPress={addPhoto} />
      {photo ? <Text testID="id-photo-added">Photo added</Text> : null}
      {/* Continuing without a photo is allowed. */}
      <Button testID="id-continue" label="Continue" onPress={next} />
    </Screen>
  )
}
