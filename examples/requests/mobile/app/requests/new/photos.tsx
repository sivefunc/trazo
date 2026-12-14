// new-photos
import {
  type ImagePickerResult,
  launchCameraAsync,
  launchImageLibraryAsync,
  requestCameraPermissionsAsync,
  requestMediaLibraryPermissionsAsync,
} from 'expo-image-picker'
import { router } from 'expo-router'
import { useState } from 'react'
import { Image, Platform, StyleSheet, Text, View } from 'react-native'
import { useSession } from '../../../src/session'
import { Button, Screen, Title } from '../../../src/ui'

const MAX_PHOTOS = 3

export default function NewPhotos() {
  const { draft, updateDraft } = useSession()
  const [denied, setDenied] = useState(false)
  const [cameraDenied, setCameraDenied] = useState(false)

  function add(result: ImagePickerResult) {
    const picked = result.assets?.[0]?.base64
    if (!result.canceled && picked) updateDraft({ photos: [...draft.photos, picked] })
  }

  // The native photo library on iOS and Android; a file input on the web build. Only iOS can
  // refuse: Android 13 and later and the web give the picker without a permission.
  async function addPhoto() {
    const permission = await requestMediaLibraryPermissionsAsync()
    setDenied(!permission.granted)
    if (!permission.granted) return
    add(await launchImageLibraryAsync({ base64: true, quality: 0.3 }))
  }

  async function takePhoto() {
    const permission = await requestCameraPermissionsAsync()
    setCameraDenied(!permission.granted)
    if (!permission.granted) return
    add(await launchCameraAsync({ base64: true, quality: 0.3 }))
  }

  return (
    <Screen>
      <Title>Add photos</Title>
      <Text testID="photos-count">
        {draft.photos.length} of {MAX_PHOTOS}
      </Text>
      <View style={styles.photos}>
        {draft.photos.map((photo, i) => (
          <Image
            // biome-ignore lint/suspicious/noArrayIndexKey: photos are only ever appended
            key={i}
            source={{ uri: `data:image/jpeg;base64,${photo}` }}
            style={styles.photo}
          />
        ))}
      </View>
      {denied && (
        <Text testID="photos-denied">
          Photos are turned off for this app. Turn them on in Settings to add one.
        </Text>
      )}
      <Button
        testID="photos-add"
        label="Add photo"
        disabled={draft.photos.length >= MAX_PHOTOS}
        onPress={addPhoto}
      />
      {cameraDenied && (
        <Text testID="camera-denied">
          The camera is turned off for this app. Turn it on in Settings to take one.
        </Text>
      )}
      {/* A browser's file chooser already offers the camera on a phone. */}
      {Platform.OS === 'web' ? null : (
        <Button
          testID="photos-camera"
          label="Take a photo"
          disabled={draft.photos.length >= MAX_PHOTOS}
          onPress={takePhoto}
        />
      )}
      {/* Continuing without a photo is allowed. */}
      <Button
        testID="photos-continue"
        label="Continue"
        onPress={() => router.push('/requests/new/review')}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  photos: { flexDirection: 'row', gap: 8 },
  photo: { width: 96, height: 96, borderRadius: 8, backgroundColor: '#eee' },
})
