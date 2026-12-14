// Writes a 4000 × 3000 PNG (12 megapixels) at the path given, unless it is already there: a large
// photo is made on the machine that runs the flow, never committed. Synthetic: bands of color.
// Run: node examples/requests/mobile/fixtures/make-large-photo.mts ~/.cache/trazo-example/photo-12mp.png

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'

const file = process.argv[2]
if (!file) throw new Error('Give the path of the PNG to write.')
if (existsSync(file)) process.exit(0)

const [width, height] = [4000, 3000]
const row = width * 3 + 1 // a filter byte, then red, green and blue for each pixel
const pixels = Buffer.alloc(row * height)
for (let y = 0; y < height; y++)
  for (let x = 0; x < width; x++)
    pixels.set([(x >> 4) & 255, (y >> 4) & 255, ((x ^ y) >> 3) & 255], y * row + 1 + x * 3)

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

const header = Buffer.alloc(13)
header.writeUInt32BE(width, 0)
header.writeUInt32BE(height, 4)
header.set([8, 2], 8) // 8 bits per channel, RGB

mkdirSync(dirname(file), { recursive: true })
writeFileSync(
  file,
  Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]),
)
