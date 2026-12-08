// Writes the JSON Schemas from src/schema.ts to schema/, for editors and other tools.
import { writeFileSync } from 'node:fs'
import { configSchema, flowSchema } from '../src/schema.ts'

const dir = new URL('../schema/', import.meta.url)
writeFileSync(new URL('flow.schema.json', dir), `${JSON.stringify(flowSchema, null, 2)}\n`)
writeFileSync(new URL('config.schema.json', dir), `${JSON.stringify(configSchema, null, 2)}\n`)
