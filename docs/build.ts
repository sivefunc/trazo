// Keep the guides and other repository files out of the public directory.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'

const docs = import.meta.dir
const out = join(docs, '../dist')
let page = readFileSync(join(docs, 'index.html'), 'utf8')
const files = new Set(['_headers', 'robots.txt', 'sitemap.xml', 'llms.txt', 'images/banner.png'])
for (const [, path] of page.matchAll(/(?:src|srcset|href)="(images\/[\w.-]+)"/g)) files.add(path)

rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'images'), { recursive: true })
for (const file of files) cpSync(join(docs, file), join(out, file))

// Only content-hashed files get the immutable cache policy in _headers.
const build = await Bun.build({
  entrypoints: [join(docs, 'site.css'), join(docs, 'site.js')],
  outdir: out,
  naming: 'assets/[name]-[hash].[ext]',
  minify: true,
})
for (const asset of build.outputs) {
  page = page.replace(`"site${extname(asset.path)}"`, `"assets/${basename(asset.path)}"`)
}
writeFileSync(join(out, 'index.html'), page)
