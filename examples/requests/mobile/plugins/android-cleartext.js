// The sample API is plain http (the emulator reaches it at http://10.0.2.2:4010).
// Android release builds refuse plain http unless the app allows it; debug builds already do.
const { withAndroidManifest } = require('expo/config-plugins')

module.exports = (config) =>
  withAndroidManifest(config, (c) => {
    c.modResults.manifest.application[0].$['android:usesCleartextTraffic'] = 'true'
    return c
  })
