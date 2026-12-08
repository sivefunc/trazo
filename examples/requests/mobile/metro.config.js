// Metro configuration: Expo's defaults. Expo resolves the Bun workspace (the repository root and
// its isolated node_modules) on its own, so nothing is added here.
const { getDefaultConfig } = require('expo/metro-config')

module.exports = getDefaultConfig(__dirname)
