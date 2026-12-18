// Metro configuration: Expo's defaults. Expo resolves the Bun workspace (the repository root and
// its isolated node_modules) on its own.
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)

// Trazo's helper only in a build for tests (EXPO_PUBLIC_TRAZO_HELPER=1, set by the `build:*` scripts): any other
// build gets an empty module in its place, so the helper is not in it at all.
const resolve = config.resolver.resolveRequest
config.resolver.resolveRequest = (context, name, platform) =>
  name === '@sivefunc/trazo/agent' && process.env.EXPO_PUBLIC_TRAZO_HELPER !== '1'
    ? { type: 'empty' }
    : (resolve ?? context.resolveRequest)(context, name, platform)

module.exports = config
