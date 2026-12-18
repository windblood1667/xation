import { test } from 'node:test'
import assert from 'node:assert/strict'

import { renderMarkdown } from '../src/markdown.ts'
import { createTheme } from '../src/theme.ts'
import { stripAnsi, textWidth } from '../src/wrap.ts'

process.env['COLORTERM'] = 'truecolor'

const theme = createTheme(true)

test('markdown: 表格、标题、列表、代码块在窄屏和宽屏都保留长行尾部', () => {
  const long = '长内容'.repeat(15) + 'TAIL'
  for (const room of [6, 12, 21, 32, 70]) {
    for (const content of [`# ${long}`, `      - ${long}`, '```js\n' + long + '\n```',
      `| name | value | n |\n| --- | :---: | ---: |\n| ok | ${long} | 123456789 |`]) {
      const lines = renderMarkdown(content, room, theme).map(stripAnsi)
      assert.ok(lines.every(line => textWidth(line) <= room), `${room}: ${lines.join('\n')}`)
      const plain = lines.join('').replace(/[│\s]/g, '')
      assert.ok(plain.includes('TAIL'), plain)
      assert.doesNotMatch(plain, /…|\uFFFD/)
    }
  }
})

test('markdown: 标题、列表、粗体与行内代码', () => {
  const lines = renderMarkdown('# 标题\n- **重点** 和 `code`', 60, theme)
  assert.ok(lines[0]?.includes('标题'))
  assert.ok(lines[1]?.includes('重点'))
  assert.ok(lines[1]?.includes('code'))
})

test('markdown: 代码块按原文保留并加边框', () => {
  const lines = renderMarkdown('```ts\nconst a = 1\n```', 40, theme)
  const plain = lines.join('\n').replace(/\x1b\[[0-9;]*m/g, '')
  assert.ok(plain.includes('const a = 1'))
})

test('markdown: 链接变成 OSC 8 超链接', () => {
  const lines = renderMarkdown('[文档](https://example.com)', 60, theme)
  assert.ok(lines.join('\n').includes('\x1b]8;;https://example.com\x07'))
})

test('markdown: 表格按列对齐渲染', () => {
  const lines = renderMarkdown(
    '| 名称 | 数量 |\n| --- | ---: |\n| 苹果 | 3 |\n| 梨 | 12 |',
    50,
    theme,
  )
  assert.ok(lines.some((line) => line.includes('名称')))
  assert.ok(lines.some((line) => line.includes('苹果')))
  assert.ok(lines.some((line) => line.includes('12')))
  assert.ok(!lines.join('\n').includes('---'))
})

test('markdown: diff 代码块按增删着色', () => {
  const lines = renderMarkdown('```diff\n+新增\n-删除\n@@ 块 @@\n```', 50, theme)
  const joined = lines.join('\n')
  assert.ok(joined.includes('\x1b[38;2;126;198;153m'))
  assert.ok(joined.includes('\x1b[38;2;224;108;117m'))
  assert.ok(joined.includes('新增'))
})

test('markdown: 代码块按语言给关键字、字符串和注释上色', () => {
  const lines = renderMarkdown('```ts\nconst answer = "42" // 注释\n```', 60, theme)
  const joined = lines.join('\n')
  assert.ok(joined.includes('\x1b[38;2;198;120;221mconst'))
  assert.ok(joined.includes('\x1b[38;2;86;182;194m"42"'))
  assert.ok(joined.includes('注释'))
})

test('markdown: 控制字符被清理，不能注入终端控制序列', () => {
  const lines = renderMarkdown('正常\x1b[31m红色', 40, theme)
  assert.ok(!lines.join('\n').includes('\x1b[38;2;224;108;117m红色'))
})
