// Publish only the landing page and the files it uses, leaving the guides and README artwork out.
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const docs = import.meta.dir
const out = join(docs, '../dist')
const page = readFileSync(join(docs, 'index.html'), 'utf8')
const files = new Set(['index.html'])
for (const [, path] of page.matchAll(/(?:src|href)="((?:images\/)?[\w.-]+)"/g)) files.add(path)

rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'images'), { recursive: true })
for (const file of files) cpSync(join(docs, file), join(out, file))
