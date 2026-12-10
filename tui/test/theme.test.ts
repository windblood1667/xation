import { test } from 'node:test'
import assert from 'node:assert/strict'

import { CLAUDE_COLORS, createTheme } from '../src/theme.ts'

test('theme: 不支持真彩时把 24 位色降到 256 色', () => {
  const theme = createTheme(true, CLAUDE_COLORS, false)
  const output = theme.accent('x')
  assert.ok(output.includes('38;5;'))
  assert.ok(!output.includes('38;2;'))
})

test('theme: 支持真彩时保留 24 位色', () => {
  const theme = createTheme(true, CLAUDE_COLORS, true)
  assert.ok(theme.accent('x').includes('38;2;217;119;87'))
})
