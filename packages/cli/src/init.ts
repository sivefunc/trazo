// `trazo init`: a first config and a first flow in this folder, and what the computer still lacks.
// It never changes a file that is there, so running it again only checks.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Platform } from '@trazo/format'
import type { Provider } from '@trazo/provider-api'
import { maestroProvider } from '@trazo/provider-maestro'
import { playwrightProvider } from '@trazo/provider-playwright'
import pkg from '../package.json' with { type: 'json' }
import { EXIT } from './output.ts'
import { CONFIG_FILE } from './validate.ts'

interface AppIds {
  scheme: string
  ios: string
  android: string
}

/** The ids of the Expo app in this folder, from its `app.json`; made-up ones when there is none. */
function appIds(cwd: string): AppIds {
  const ids = { scheme: 'example', ios: 'com.example.app', android: 'com.example.app' }
  try {
    const { expo } = JSON.parse(readFileSync(join(cwd, 'app.json'), 'utf8'))
    return {
      scheme: [expo.scheme].flat()[0] ?? ids.scheme,
      ios: expo.ios?.bundleIdentifier ?? ids.ios,
      android: expo.android?.package ?? ids.android,
    }
  } catch {
    return ids
  }
}

const configFile = ({ scheme, ios, android }: AppIds) => `\
# yaml-language-server: $schema=./node_modules/${pkg.name}/schema/config.schema.json
flows: flows
store: .trazo # the runs and their screenshots; not for git
targets:
  mobile:
    kind: app
    ios: ${ios} # bundle identifier
    android: ${android} # package
    scheme: ${scheme} # of the app's links: ${scheme}://profile
    web: http://localhost:8081 # the app's web build, while it is being served
`

const flowFile = `\
# yaml-language-server: $schema=../node_modules/${pkg.name}/schema/flow.schema.json
name: first-screen
title: Person opens the app
steps:
  - on: mobile
    screen: first-screen
    # What the screen must show, by its text or its testID:
    # landmarks: ['Welcome', { id: sign-in }]
`

/** Writes what is not there yet, and says which. */
export function writeFirstFiles(cwd: string): void {
  if (existsSync(join(cwd, CONFIG_FILE))) {
    console.log(`${CONFIG_FILE} is already there.`)
    return
  }
  writeFileSync(join(cwd, CONFIG_FILE), configFile(appIds(cwd)))
  console.log(`${CONFIG_FILE} written.`)
  const flow = join('flows', 'first-screen.flow.yaml')
  if (!existsSync(join(cwd, flow))) {
    mkdirSync(join(cwd, 'flows'), { recursive: true })
    writeFileSync(join(cwd, flow), flowFile)
    console.log(`${flow} written.`)
  }
  const ignore = join(cwd, '.gitignore')
  const ignored = existsSync(ignore) ? readFileSync(ignore, 'utf8') : ''
  if (!/^\/?\.trazo\/?$/m.test(ignored))
    appendFileSync(ignore, `${ignored === '' || ignored.endsWith('\n') ? '' : '\n'}.trazo/\n`)
}

export async function initCommand(cwd: string): Promise<number> {
  writeFirstFiles(cwd)
  console.log()
  const maestro = maestroProvider()
  const checks: [string, Platform, Provider][] = [
    ['Web', 'web', playwrightProvider()],
    ['iOS', 'ios', maestro],
    ['Android', 'android', maestro],
  ]
  for (const [name, platform, provider] of checks) {
    const lacks = await provider.missing(platform)
    console.log(lacks.length === 0 ? `✓ ${name}: ready` : `✗ ${name}`)
    for (const line of lacks) console.log(`    ${line}`)
  }
  const trazo = process.env.npm_config_user_agent?.startsWith('npm/') ? 'npx trazo' : 'bunx trazo'
  console.log(`
Next: check the ids in ${CONFIG_FILE}, start the app, then
  ${trazo} run first-screen --platform web
  ${trazo} run first-screen --platform ios --device <udid>        (xcrun simctl list devices booted)
  ${trazo} run first-screen --platform android --device <serial>  (adb devices)
  ${trazo} serve`)
  return EXIT.ok
}
