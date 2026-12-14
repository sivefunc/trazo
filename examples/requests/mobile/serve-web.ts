// Serves the app's web build (`dist/`) on 127.0.0.1. Every path that is not a file answers
// index.html, so a link to any screen opens the app there, as a deployed site does; `expo serve`
// answers "Not Found". Run: node examples/requests/mobile/serve-web.ts 8081

import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'

const dist = join(import.meta.dirname, 'dist')
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
}

createServer(async (req, res) => {
  // `normalize` on an absolute path drops every `..`, so nothing outside dist/ is read.
  const path = normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname))
  const file = extname(path) ? path : '/index.html'
  try {
    const bytes = await readFile(join(dist, file))
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
    res.end(bytes)
  } catch {
    res.writeHead(404).end('Not found')
  }
}).listen(Number(process.argv[2] ?? 8081), '127.0.0.1')
