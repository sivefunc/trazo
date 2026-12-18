// A link for tests: `/test/reset` makes the app as freshly installed without closing it, so Trazo need
// not relaunch it between flows (`resetLink` and `start: reset` in flows.config.yaml). It shows the
// element `trazo-reset` for Trazo to see, empties what the app keeps on the device, and reloads its code.
// `+native-intent.tsx` sends the reloaded app to `/`. A real product has it in its test build only.
import { reloadAppAsync } from 'expo'
import { useEffect } from 'react'
import { Text, View } from 'react-native'
import { RESET_MARK } from '../+native-intent'

export default function TestReset() {
  useEffect(() => {
    localStorage.clear()
    localStorage.setItem(RESET_MARK, '1')
    // On the screen long enough for Trazo, which reads it through Maestro in 0.1 to 0.3 s on iOS and up to 1 s on
    // Android: two reads at least.
    const t = setTimeout(() => void reloadAppAsync('test reset'), 2000)
    return () => clearTimeout(t)
  }, [])
  return (
    <View testID="trazo-reset" style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <Text>Resetting</Text>
    </View>
  )
}
