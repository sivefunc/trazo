import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseFlow } from '../src/index.ts'

const flowsDir = join(import.meta.dirname, 'fixtures/parse/flows')

test('an error three levels deep reports the line and column of the bad value', () => {
  const { flow, diagnostics } = parseFlow(join(flowsDir, 'deep.flow.yaml'), flowsDir)
  assert.equal(flow, undefined)
  assert.equal(diagnostics.length, 1)
  // steps[1].do[0].type.text: [Ana]
  assert.deepEqual([diagnostics[0]?.line, diagnostics[0]?.col], [9, 49])
  assert.match(diagnostics[0]?.message ?? '', /^Step 2, action 1, `type`, `text` must be text\.$/)
})

test('a misspelled key is an error on its own line', () => {
  const { diagnostics } = parseFlow(join(flowsDir, 'typo.flow.yaml'), flowsDir)
  assert.equal(diagnostics.length, 1)
  assert.deepEqual([diagnostics[0]?.line, diagnostics[0]?.col], [7, 5])
  assert.equal(diagnostics[0]?.message, 'Unknown key `scren` in step 2.')
})

test('the category is the folder under the flows folder, empty at the top', () => {
  const { flow, diagnostics } = parseFlow(join(flowsDir, 'cases/x.flow.yaml'), flowsDir)
  assert.deepEqual(diagnostics, [])
  assert.equal(flow?.category, 'cases')
  assert.equal(flow?.steps[0]?.at.line, 4)
  assert.match(flow?.hash ?? '', /^[0-9a-f]{64}$/)
  assert.equal(parseFlow(join(flowsDir, 'top.flow.yaml'), flowsDir).flow?.category, '')
})

test('a wait is for a selector or a pause in ms, never both', () => {
  const ok = parseFlow(join(flowsDir, 'wait/pause.flow.yaml'), flowsDir)
  assert.deepEqual(ok.diagnostics, [])
  assert.deepEqual(ok.flow?.steps[0]?.do, [
    { wait: { for: { id: 'home-title' }, timeout: 5000 } },
    { wait: { ms: 31000 } },
  ])
  const both = parseFlow(join(flowsDir, 'wait/both.flow.yaml'), flowsDir)
  assert.equal(both.flow, undefined)
  assert.equal(both.diagnostics.length, 1)
})

test('an upload names its picker, photos or files, or leaves it out', () => {
  const ok = parseFlow(join(flowsDir, 'upload/pickers.flow.yaml'), flowsDir)
  assert.deepEqual(ok.diagnostics, [])
  assert.deepEqual(ok.flow?.steps[0]?.do, [
    { upload: { into: { id: 'photos-add' }, file: 'fixtures/window.png' } },
    { upload: { into: { id: 'proof-add' }, file: 'fixtures/proof.png', picker: 'files' } },
  ])
  const bad = parseFlow(join(flowsDir, 'upload/unknown-picker.flow.yaml'), flowsDir)
  assert.equal(bad.flow, undefined)
  assert.equal(bad.diagnostics.length, 1)
  assert.equal(bad.diagnostics[0]?.line, 7)
  assert.equal(
    bad.diagnostics[0]?.message,
    'Step 1, action 1, `upload`, `picker` must be one of `photos`, `files`.',
  )
})
