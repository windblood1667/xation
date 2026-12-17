import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  CONTEXT_LIMIT_PERCENT,
  contextDangerThreshold,
  contextTone,
  estimateTokens,
  formatDuration,
  formatTokens,
  interruptSummary,
  paintMetricText,
  turnSummary,
} from '../src/format.ts'
import { CLAUDE_COLORS, createTheme } from '../src/theme.ts'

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

test('interruptSummary: matches the interrupted transcript line', () => {
  assert.equal(
    interruptSummary(63_000, 0),
    'Interrupted after 1m 3s, took 0 tok.',
  )
})

test('estimateTokens: CJK counts per character, latin per four', () => {
  assert.equal(estimateTokens('你好'), 2)
  assert.equal(estimateTokens('abcdefgh'), 2)
  assert.equal(estimateTokens(''), 0)
})

test('contextTone: 正常用品牌色，达到危险线才加亮', () => {
  const theme = createTheme(true, CLAUDE_COLORS, true)
  assert.equal(contextTone(theme, 10)('x'), theme.accent('x'))
  assert.equal(contextTone(theme, 64)('x'), theme.accent('x'))
  assert.equal(contextTone(theme, 65)('x'), theme.accent('x'))
  assert.equal(contextTone(theme, 84)('x'), theme.accent('x'))
  assert.equal(contextTone(theme, 85)('x'), theme.splash('x'))
  assert.equal(contextTone(theme, 79, 80)('x'), theme.accent('x'))
  assert.equal(contextTone(theme, 80, 80)('x'), theme.splash('x'))
})

test('contextDangerThreshold: 压缩线与逼近上限取更早的一条', () => {
  assert.equal(CONTEXT_LIMIT_PERCENT, 85)
  assert.equal(contextDangerThreshold(null), 85)
  assert.equal(contextDangerThreshold(70), 70)
  assert.equal(contextDangerThreshold(95), 85)
})

test('paintMetricText: tok 与上下文指标统一用品牌色，其余文字保留原样式', () => {
  const theme = createTheme(true, CLAUDE_COLORS, true)
  const output = paintMetricText('Worked for 3m 4s, took 3465 tok.', theme, theme.faint)
  assert.ok(output.includes(theme.faint('Worked for 3m 4s, took ')))
  assert.ok(output.includes(theme.accent('3465 tok')))
  assert.ok(output.includes(theme.faint('.')))

  const context = paintMetricText('自动压缩：上下文 80%（约 800 tok）', theme)
  assert.ok(context.includes(theme.accent('上下文 80%')))
  assert.ok(context.includes(theme.accent('800 tok')))

  assert.equal(paintMetricText('3465 tok', createTheme(false)), '3465 tok')
})
