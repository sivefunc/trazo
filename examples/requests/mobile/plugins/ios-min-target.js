// Xcode 27 refuses pods whose iOS deployment target is under 15.0 (some React Native pods still say 12.4 or 13.4).
// This raises every pod's target to at least 15.1, at the end of the Podfile's post_install.
const fs = require('node:fs')
const path = require('node:path')
const { withDangerousMod } = require('expo/config-plugins')

const LINE =
  "    installer.pods_project.targets.each { |t| t.build_configurations.each { |c| c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.1' if c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'].to_f < 15.1 } }"

module.exports = (config) =>
  withDangerousMod(config, [
    'ios',
    (c) => {
      const file = path.join(c.modRequest.platformProjectRoot, 'Podfile')
      const podfile = fs.readFileSync(file, 'utf8')
      if (!podfile.includes(LINE)) {
        fs.writeFileSync(
          file,
          podfile.replace(/(react_native_post_install\([\s\S]*?\n\s*\))/, `$1\n${LINE}`),
        )
      }
      return c
    },
  ])
