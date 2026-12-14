// Android: a link that finds the app closed by the system opens the link's page.
//
// When the system ends an app in the background, its activity stays in the recent apps. A link then
// brings that activity back with the intent it first had (the icon's, with no link) and hands it the
// link at once in `onNewIntent`, before Expo has loaded the app: Expo drops it and the app opens on
// its first page. `setIntent` keeps the link as the activity's intent, which the app reads as it
// starts. The flow `stay-signed-in` checks it.
const { withMainActivity } = require('expo/config-plugins')

const anchor = 'class MainActivity : ReactActivity() {\n'
const override = `  override fun onNewIntent(intent: android.content.Intent) {
    setIntent(intent)
    super.onNewIntent(intent)
  }

`

module.exports = (config) =>
  withMainActivity(config, (c) => {
    const { contents } = c.modResults
    if (contents.includes(override)) return c
    if (!contents.includes(anchor))
      throw new Error('MainActivity.kt has no line to add onNewIntent to')
    c.modResults.contents = contents.replace(anchor, anchor + override)
    return c
  })
