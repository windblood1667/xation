import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  CLAUDE_COLORS,
  createTheme,
  MARGIN_DARK_COLORS,
  MARGIN_LIGHT_COLORS,
  MONO_COLORS,
} from '../src/theme.ts'

test('theme: 不支持真彩时把 24 位色降到 256 色', () => {
  const theme = createTheme(true, CLAUDE_COLORS, false)
  const output = theme.accent('x')
  assert.ok(output.includes('38;5;'))
  assert.ok(!output.includes('38;2;'))
})

test('theme: 支持真彩时保留 24 位色', () => {
  const theme = createTheme(true, CLAUDE_COLORS, true)
  assert.ok(theme.accent('x').includes('38;2;205;130;110'))
})

test('theme: 底色在真彩与 256 色下都能生成背景序列', () => {
  const truecolor = createTheme(true, CLAUDE_COLORS, true)
  assert.ok(truecolor.surface('x').includes('48;2;32;24;21'))
  assert.ok(truecolor.selection('x').includes('48;2;48;34;29'))
  assert.ok(truecolor.cell(4, 'x').includes('48;2;90;58;46'))

  const fallback = createTheme(true, CLAUDE_COLORS, false)
  assert.ok(fallback.surface('x').includes('48;5;'))
  assert.ok(!fallback.surface('x').includes('48;2;'))
})

test('theme: 选择性复位让底色包住多段彩色文字', () => {
  const theme = createTheme(true, CLAUDE_COLORS, true)
  const output = theme.selection(theme.accent('x'))
  assert.ok(output.includes('48;2;48;34;29'))
  assert.ok(output.includes('38;2;205;130;110'))
  assert.ok(output.includes('\x1b[39m'))
  assert.ok(output.includes('\x1b[49m'))
  assert.ok(!output.includes('\x1b[0m'))
})

test('theme: 日历四档底色在 claude 与 mono 下都互不相同', () => {
  for (const colors of [CLAUDE_COLORS, MONO_COLORS]) {
    const codes = [colors.cell1, colors.cell2, colors.cell3, colors.cell4]
    assert.equal(new Set(codes).size, 4)
  }
})

test('theme: cell(0) 不铺底色，关闭颜色时所有底色返回纯文本', () => {
  const theme = createTheme(true, CLAUDE_COLORS, true)
  assert.equal(theme.cell(0, 'x'), 'x')

  const plain = createTheme(false, CLAUDE_COLORS, true)
  assert.equal(plain.surface('x'), 'x')
  assert.equal(plain.selection('x'), 'x')
  assert.equal(plain.cell(4, 'x'), 'x')
})

test('theme: effort splash uses a distinct brand highlight', () => {
  for (const colors of [MARGIN_DARK_COLORS, MARGIN_LIGHT_COLORS]) {
    assert.notEqual(colors.splash, colors.accent)
    const theme = createTheme(true, colors, true)
    assert.ok(theme.splash('x').includes(colors.splash))
  }
})
