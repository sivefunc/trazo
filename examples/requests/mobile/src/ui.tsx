// The only shared pieces of the app's screens, built from React Native core components.
// Every `testID` goes on the element itself (the Text, the TextInput, the Pressable).

import type { ReactNode } from 'react'
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from 'react-native'
import { useTextScale } from './text'

export function Screen({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      // iOS 26+ draws the header over the page; this keeps the page below it (and below the status bar).
      contentInsetAdjustmentBehavior="automatic"
      // Without this, the first tap on a button while a text field has focus only closes the keyboard.
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  )
}

export function Title({ children, testID }: { children: ReactNode; testID?: string }) {
  const scale = useTextScale()
  return (
    <Text testID={testID} style={[styles.title, { fontSize: 28 * scale }]}>
      {children}
    </Text>
  )
}

/** A labeled text field. Error text, when given, shows under it with its own testID. */
export function Field({
  label,
  testID,
  error,
  errorTestID,
  ...input
}: {
  label: string
  testID: string
  error?: string | null
  errorTestID?: string
} & Pick<
  TextInputProps,
  'value' | 'onChangeText' | 'keyboardType' | 'multiline' | 'autoCapitalize' | 'maxLength'
>) {
  const scale = useTextScale()
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { fontSize: 16 * scale }]}>{label}</Text>
      <TextInput
        testID={testID}
        accessibilityLabel={label}
        style={[styles.input, { fontSize: 18 * scale }, input.multiline && styles.multiline]}
        autoCorrect={false}
        {...input}
      />
      {error ? (
        <Text testID={errorTestID} style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  )
}

/** A button. `selected` is for choices (an option that is picked shows filled). */
export function Button({
  label,
  onPress,
  testID,
  disabled = false,
  selected,
  color,
}: {
  label: string
  onPress: () => void
  testID?: string
  disabled?: boolean
  selected?: boolean
  color?: string // fill color; blue when not given
}) {
  const isChoice = selected !== undefined
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled, ...(isChoice ? { selected } : {}) }}
      style={[
        styles.button,
        color !== undefined && { backgroundColor: color },
        isChoice && !selected && styles.choice,
        disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.buttonText, isChoice && !selected && styles.choiceText]}>{label}</Text>
    </Pressable>
  )
}

const blue = '#1d4ed8'

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 24, gap: 16 },
  title: { fontWeight: '700', color: '#111' },
  field: { gap: 6 },
  label: { color: '#333' },
  input: { borderWidth: 1, borderColor: '#bbb', borderRadius: 8, padding: 12, color: '#111' },
  multiline: { minHeight: 120, textAlignVertical: 'top' },
  error: { color: '#b91c1c', fontSize: 15 },
  button: { backgroundColor: blue, borderRadius: 8, padding: 14, alignItems: 'center' },
  buttonText: { color: '#fff', fontSize: 17, fontWeight: '600' },
  choice: { backgroundColor: '#fff', borderWidth: 1, borderColor: blue },
  choiceText: { color: blue },
  disabled: { opacity: 0.4 },
})
