// Native alerts (`Alert.alert`, `Alert.prompt`) are drawn by the system, outside React's tree: while one
// is up, what the tree shows is under it. The helper counts them by wrapping React Native's `Alert`, so it
// can leave the screen to the device meanwhile.

type Button = { text?: string; onPress?: (...args: unknown[]) => unknown; style?: string }
type Options = { onDismiss?: () => void; [k: string]: unknown }

export interface AlertModule {
  alert: (...args: unknown[]) => unknown
  prompt?: (...args: unknown[]) => unknown
}

/**
 * Wraps `Alert.alert` and `Alert.prompt`: each call is one alert up, until any of its buttons is pressed or
 * `options.onDismiss` fires (Android, a tap outside). Without buttons the alert gets the one React Native
 * gives it, `OK`, so its press is heard. Returns how many are up.
 */
export function trackAlerts(Alert: AlertModule): () => number {
  let open = 0
  let inside = 0 // `Alert.alert` calls `Alert.prompt` on iOS: one alert, counted once
  const opened = () => {
    open++
    let closed = false
    return () => {
      if (closed) return
      closed = true
      open--
    }
  }
  const buttons = (list: unknown, close: () => void): Button[] =>
    (Array.isArray(list) && list.length > 0 ? (list as Button[]) : [{ text: 'OK' }]).map((b) => ({
      ...b,
      onPress: (...args: unknown[]) => {
        close()
        return b.onPress?.(...args)
      },
    }))
  const options = (o: unknown, close: () => void): Options => {
    const given = (typeof o === 'object' && o !== null ? o : {}) as Options
    return {
      ...given,
      onDismiss: () => {
        close()
        given.onDismiss?.()
      },
    }
  }
  const alert = Alert.alert
  Alert.alert = (...args: unknown[]) => {
    if (inside > 0) return alert.apply(Alert, args)
    const close = opened()
    const [title, message, list, opts] = args
    inside++
    try {
      return alert.call(Alert, title, message, buttons(list, close), options(opts, close))
    } finally {
      inside--
    }
  }
  const prompt = Alert.prompt
  if (prompt)
    Alert.prompt = (...args: unknown[]) => {
      if (inside > 0) return prompt.apply(Alert, args)
      const close = opened()
      const [title, message, callbackOrButtons, kind, value, keyboard, opts] = args
      // A callback alone, or none: React Native's own buttons (a text prompt has two), its cancel one heard too.
      const cancel = { text: 'Cancel', style: 'cancel' }
      const list =
        typeof callbackOrButtons === 'function'
          ? [cancel, { text: 'OK', onPress: callbackOrButtons as Button['onPress'] }]
          : Array.isArray(callbackOrButtons) && callbackOrButtons.length > 0
            ? callbackOrButtons
            : (kind ?? 'plain-text') === 'default'
              ? undefined
              : [cancel, { text: 'OK' }]
      inside++
      try {
        return prompt.call(
          Alert,
          title,
          message,
          buttons(list, close),
          kind,
          value,
          keyboard,
          options(opts, close),
        )
      } finally {
        inside--
      }
    }
  return () => open
}
