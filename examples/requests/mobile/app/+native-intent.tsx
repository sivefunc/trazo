// Every link that opens the app passes here. Only the start that follows `/test/reset` changes: it
// goes to `/`, as a fresh start does. Without it the reloaded app would open the link the process
// started with: on iOS an earlier flow's, on Android `/test/reset` itself, which would reset again.
import 'expo-sqlite/localStorage/install'

export const RESET_MARK = 'test-reset'

// Read once, when the app's code starts, before the router asks for the first link.
const afterReset = localStorage.getItem(RESET_MARK) === '1'
localStorage.removeItem(RESET_MARK)

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  return initial && afterReset ? '/' : path
}
