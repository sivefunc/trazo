// The device itself, outside Maestro: is it there, its profile name, a frozen status bar
// (spec 6.4), and screenshots. Only the device named by `--device` is ever touched.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { PhonePlatform } from './compile.ts'

const exec = promisify(execFile)
const BUFFER = 64 * 1024 * 1024

async function out(cmd: string, args: string[]): Promise<string> {
  const { stdout } = await exec(cmd, args, { timeout: 60_000, maxBuffer: BUFFER })
  return stdout
}

const kebab = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

interface SimDevice {
  udid: string
  state: string
  deviceTypeIdentifier?: string
  name: string
}

async function simulator(udid: string): Promise<SimDevice | undefined> {
  const list = JSON.parse(await out('xcrun', ['simctl', 'list', 'devices', '--json'])) as {
    devices: Record<string, SimDevice[]>
  }
  return Object.values(list.devices)
    .flat()
    .find((d) => d.udid === udid)
}

/** Checks the device is there and running, and returns its profile name. */
export async function checkDevice(platform: PhonePlatform, device: string): Promise<string> {
  if (platform === 'ios') {
    const sim = await simulator(device).catch(() => undefined)
    if (!sim) throw new Error(`No iOS simulator has the udid ${device}.`)
    if (sim.state !== 'Booted') throw new Error(`The simulator ${device} is not booted.`)
    // "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro" -> "ios-iphone-17-pro"
    const type = sim.deviceTypeIdentifier?.split('.').pop() ?? sim.name
    return `ios-${kebab(type)}`
  }
  const state = await out('adb', ['-s', device, 'get-state']).catch(() => '')
  if (state.trim() !== 'device') throw new Error(`No Android device ${device} is ready on adb.`)
  const model = await out('adb', ['-s', device, 'shell', 'getprop', 'ro.product.model'])
  return `android-${kebab(model.trim())}`
}

const demo = (device: string, command: string, extra: string[] = []) => [
  '-s',
  device,
  'shell',
  'am',
  'broadcast',
  '-a',
  'com.android.systemui.demo',
  '-e',
  'command',
  command,
  ...extra,
]

/** Freezes the status bar: 9:41, full battery and signal, no notifications. */
export async function prepare(platform: PhonePlatform, device: string): Promise<void> {
  if (platform === 'ios') {
    await out('xcrun', [
      'simctl',
      'status_bar',
      device,
      'override',
      '--time',
      '9:41',
      '--batteryState',
      'charged',
      '--batteryLevel',
      '100',
      '--cellularBars',
      '4',
      '--wifiBars',
      '3',
    ])
    return
  }
  await out('adb', ['-s', device, 'shell', 'settings', 'put', 'global', 'sysui_demo_allowed', '1'])
  for (const args of [
    demo(device, 'enter'),
    demo(device, 'clock', ['-e', 'hhmm', '0941']),
    demo(device, 'battery', ['-e', 'level', '100', '-e', 'plugged', 'false']),
    demo(device, 'network', ['-e', 'wifi', 'show', '-e', 'level', '4']),
    demo(device, 'network', ['-e', 'mobile', 'show', '-e', 'datatype', 'none', '-e', 'level', '4']),
    demo(device, 'notifications', ['-e', 'visible', 'false']),
  ])
    await out('adb', args)
}

/** Undoes `prepare`. */
export async function restore(platform: PhonePlatform, device: string): Promise<void> {
  if (platform === 'ios') await out('xcrun', ['simctl', 'status_bar', device, 'clear'])
  else await out('adb', demo(device, 'exit'))
}

/**
 * A full-size PNG from the device. Maestro's `take_screenshot` answers a JPEG scaled down to
 * 2000 px, which a pixel diff cannot use.
 */
export async function screenshot(platform: PhonePlatform, device: string): Promise<Uint8Array> {
  const [cmd, args] =
    platform === 'ios'
      ? ['xcrun', ['simctl', 'io', device, 'screenshot', '--type=png', '-']]
      : ['adb', ['-s', device, 'exec-out', 'screencap', '-p']]
  const { stdout } = await exec(cmd, args, {
    encoding: 'buffer',
    timeout: 60_000,
    maxBuffer: BUFFER,
  })
  return new Uint8Array(stdout)
}
