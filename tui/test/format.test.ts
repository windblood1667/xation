import { test } from 'node:test'
import assert from 'node:assert/strict'

import { estimateTokens, formatDuration, formatTokens, turnSummary } from '../src/format.ts'

test('formatDuration: seconds and minutes', () => {
  assert.equal(formatDuration(0), '0s')
  assert.equal(formatDuration(63_000), '1m 3s')
  assert.equal(formatDuration(184_000), '3m 4s')
})

test('formatTokens: keeps the exact count', () => {
  assert.equal(formatTokens(286), '286')
  assert.equal(formatTokens(3465), '3465')
})

test('turnSummary: matches the transcript line', () => {
  assert.equal(turnSummary(184_000, 3465), 'Worked for 3m 4s, took 3465 tok.')
})

test('estimateTokens: CJK counts per character, latin per four', () => {
  assert.equal(estimateTokens('你好'), 2)
  assert.equal(estimateTokens('abcdefgh'), 2)
  assert.equal(estimateTokens(''), 0)
})
