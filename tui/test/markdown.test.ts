import { test } from 'node:test'
import assert from 'node:assert/strict'

import { renderMarkdown } from '../src/markdown.ts'
import { createTheme } from '../src/theme.ts'

const theme = createTheme(true)

test('markdown: 标题、列表、粗体与行内代码', () => {
  const lines = renderMarkdown('# 标题\n- **重点** 和 `code`', 60, theme)
  assert.ok(lines[0]?.includes('标题'))
  assert.ok(lines[1]?.includes('重点'))
  assert.ok(lines[1]?.includes('code'))
})

test('markdown: 代码块按原文保留并加边框', () => {
  const lines = renderMarkdown('```ts\nconst a = 1\n```', 40, theme)
  assert.ok(lines.some((line) => line.includes('const a = 1')))
})

test('markdown: 链接变成 OSC 8 超链接', () => {
  const lines = renderMarkdown('[文档](https://example.com)', 60, theme)
  assert.ok(lines.join('\n').includes('\x1b]8;;https://example.com\x07'))
})

test('markdown: 控制字符被清理，不能注入终端控制序列', () => {
  const lines = renderMarkdown('正常\x1b[31m红色', 40, theme)
  assert.ok(!lines.join('\n').includes('\x1b[31m'))
})
