// Turns the PNGs of a store from before WebP into lossless WebP, under the same names, so nothing
// in the database changes. A PNG is deleted only after its WebP was read back with the same pixels
// and written. Cut off, it can be run again: it does what is left.
// Usage: node packages/store/scripts/png-to-webp.ts <store folder, the one with store.sqlite>

import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { webpOf } from '../src/images.ts'
import { objectPath, writeObject } from '../src/objects.ts'

const dir = process.argv[2]
if (!dir || !existsSync(join(dir, 'store.sqlite'))) {
  console.error('Usage: png-to-webp.ts <store folder, the one with store.sqlite>')
  process.exit(2)
}
const objects = join(dir, 'objects')
// A store no run has written to yet has no objects folder.
const folders = (existsSync(objects) ? readdirSync(objects) : []).filter((d) =>
  /^[0-9a-f]{2}$/.test(d),
)
const hashes = folders.flatMap((d) =>
  readdirSync(join(objects, d))
    .filter((f) => /^[0-9a-f]{62}\.png$/.test(f))
    .map((f) => d + f.slice(0, -4)),
)
let next = 0
let before = 0
let after = 0
let kept = 0
const worker = async () => {
  while (next < hashes.length) {
    const hash = hashes[next++] as string
    const path = objectPath(dir, hash, 'png')
    const png = readFileSync(path)
    const webp = await webpOf(png).catch((e: Error) => {
      console.error(`${path}: ${e.message.split('\n')[0]}`)
      return undefined
    })
    if (!webp) {
      kept++
      continue
    }
    writeObject(objectPath(dir, hash, 'webp'), webp)
    rmSync(path)
    before += png.length
    after += webp.length
  }
}
await Promise.all(Array.from({ length: 4 }, worker))
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`
console.log(
  `${hashes.length - kept} PNGs to WebP: ${mb(before)} to ${mb(after)}; ${kept} kept as PNG`,
)
