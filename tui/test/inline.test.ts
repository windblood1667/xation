import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createInlineInput, inlineInputKey, renderInlineInput } from '../src/inline.ts'
import { createTheme } from '../src/theme.ts'

test('inline: 输入、移动、删除和提交', () => {
  let input = createInlineInput('abc', 3)
  input = inlineInputKey(input, { type: 'text', text: 'd' }).input
  assert.equal(input.value, 'abcd')

  input = inlineInputKey(input, { type: 'backspace' }).input
  assert.equal(input.value, 'abc')

  input = inlineInputKey(input, { type: 'left' }).input
  assert.equal(input.cursor, 2)

  const result = inlineInputKey(input, { type: 'enter' })
  assert.equal(result.submit, 'abc')
})

test('inline: Esc 取消，上下不翻历史', () => {
  const input = createInlineInput('abc')
  assert.equal(inlineInputKey(input, { type: 'escape' }).cancel, true)
  assert.equal(inlineInputKey(input, { type: 'up' }).input.value, 'abc')
})

test('inline: 掩码显示不泄露内容', () => {
  const theme = createTheme(false)
  const input = createInlineInput('secret', 2, true)
  assert.equal(renderInlineInput(input, theme), '******')
})

test('inline: 启用颜色时光标位置可见', () => {
  const theme = createTheme(true)
  const input = createInlineInput('abc', 1)
  const rendered = renderInlineInput(input, theme)
  assert.match(rendered, /\x1b\[7m/)
  assert.match(rendered, /a/)
  assert.match(rendered, /c/)
})
