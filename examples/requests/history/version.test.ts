import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type HistoryRun, readsFromLog, versionProblem, versionTrouble } from './run.ts'

const read = (n: number, version: number, client: string) => ({ n, version, client })

test('the API log gives the version reads, and nothing else', () => {
  const log = [
    'Sample API and sites on http://127.0.0.1:4010',
    'version read {"n":1,"version":3,"client":"android"}',
    'some other line',
    'version read {"n":2,"version":3,"client":"android"}',
  ].join('\n')
  assert.deepEqual(readsFromLog(log), [read(1, 3, 'android'), read(2, 3, 'android')])
})

test('a run whose app read another version, or none, is a problem', () => {
  assert.equal(versionProblem([read(1, 3, 'ios'), read(2, 3, 'ios')], 3, 'ios', true), undefined)
  // The slow first fetch the old app answered with version 1.
  assert.match(
    versionProblem([read(1, 1, 'android'), read(2, 3, 'android')], 3, 'android', true) ?? '',
    /read version 1, not 3/,
  )
  assert.match(versionProblem([], 3, 'web', true) ?? '', /never read its version/)
  // Reads by another platform's app do not count for this run.
  assert.match(versionProblem([read(1, 3, 'ios')], 3, 'web', true) ?? '', /never read/)
  // A run with no app step (a site flow alone) needs no read.
  assert.equal(versionProblem([], 3, 'web', false), undefined)
})

test('the check fails a recorded run with a problem, or with no record above version 1', () => {
  const base: HistoryRun = {
    version: 3,
    platform: 'web',
    flows: ['new-request'],
    runId: 'r',
    result: 'ok',
    at: '2026-12-08T00:00:00.000Z',
  }
  assert.match(versionTrouble(base) ?? '', /does not record which version/)
  assert.equal(versionTrouble({ ...base, version: 1 }), undefined)
  assert.equal(versionTrouble({ ...base, appVersions: [3] }), undefined)
  assert.match(
    versionTrouble({ ...base, appVersions: [1, 3], versionProblem: 'the web app read 1' }) ?? '',
    /the web app read 1/,
  )
})
