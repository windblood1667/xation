import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createTheme, MARGIN_DARK_COLORS } from '../../../tui/src/index.ts'
import { paintContextInfoLine, paintInfoLine } from '../info-line.ts'

const theme = createTheme(true, MARGIN_DARK_COLORS, true)

test('info-line: tok 指标统一使用品牌色', () => {
  const line = paintInfoLine('会话：abc（2 条，345 tok）', theme)
  assert.ok(line.includes(theme.muted('会话：')))
  assert.ok(line.includes(theme.accent('345 tok')))
  assert.ok(!line.includes(theme.red('345 tok')))
})

test('info-line: 状态符号保留语义色，token 阈值仍使用品牌色', () => {
  const line = paintInfoLine('✓ 自动压缩：100000 token', theme)
  assert.ok(line.startsWith(theme.green('✓')))
  assert.ok(line.includes(theme.accent('100000 token')))
})

test('info-line: 上下文占用正常为品牌色，达到危险线加亮但不使用红色', () => {
  const source = '上下文占用：82%（窗口 1000 tok）'
  const normal = paintContextInfoLine(source, theme, 82, 85)
  assert.ok(normal.includes(theme.accent('上下文占用：82%')))
  assert.ok(normal.includes(theme.accent('1000 tok')))
  assert.ok(!normal.includes(theme.red('上下文占用：82%')))

  const danger = paintContextInfoLine(source, theme, 82, 80)
  assert.ok(danger.includes(theme.bold(theme.splash('上下文占用：82%'))))
  assert.ok(danger.includes(theme.accent('1000 tok')))
  assert.ok(!danger.includes(theme.red('上下文占用：82%')))
})
