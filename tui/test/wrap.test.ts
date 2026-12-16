import { test } from 'node:test'
import assert from 'node:assert/strict'

import { padToWidth, stripAnsi, textWidth } from '../src/wrap.ts'

test('wrap: padToWidth 按显示宽度补空格', () => {
  assert.equal(padToWidth('ab', 5), 'ab   ')
  assert.equal(padToWidth('中文', 6), '中文  ')
  assert.equal(padToWidth('😀', 4), '😀  ')
})

test('wrap: padToWidth 不截断已经超宽的文字', () => {
  assert.equal(padToWidth('abc', 2), 'abc')
  assert.equal(padToWidth('中文', 2), '中文')
})

test('wrap: stripAnsi 去掉 SGR 与 OSC 序列', () => {
  assert.equal(stripAnsi('\x1b[38;2;1;2;3m红\x1b[39m'), '红')
  assert.equal(stripAnsi('\x1b]8;;https://example.test\x07label\x1b]8;;\x07'), 'label')
  assert.equal(stripAnsi('plain'), 'plain')
})

test('wrap: 去掉着色后可以按真实宽度补空格', () => {
  const styled = '\x1b[48;2;1;2;3m中文\x1b[49m'
  assert.equal(padToWidth(stripAnsi(styled), 6), '中文  ')
  assert.equal(textWidth(stripAnsi(styled)), 4)
})
