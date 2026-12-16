import { test } from 'node:test'
import assert from 'node:assert/strict'

import { clampSelect, moveSelect, selectRows, selectWindow } from '../src/select.ts'
import { CLAUDE_COLORS, createTheme } from '../src/theme.ts'
import { stripAnsi, textWidth } from '../src/wrap.ts'

const theme = createTheme(false)
const options = [
  { label: 'Selection A' },
  { label: 'Selection B' },
  { label: 'Selection C' },
]

test('select: 选中项用 > 标记，其余用空格', () => {
  const rows = selectRows({ options, index: 1 }, theme)
  assert.deepEqual(
    rows.map((row) => row.text),
    ['  Selection A', '> Selection B', '  Selection C'],
  )
})

test('select: 悬停项也显示 > 指示器', () => {
  const rows = selectRows({ options, index: 0, hoverIndex: 1 }, theme)
  assert.equal(rows[1]?.text, '> Selection B')
})

test('select: showSelection=false 时不画 > 光标', () => {
  const rows = selectRows({ options, index: 1, showSelection: false }, theme)
  assert.equal(rows[1]?.text, '  Selection B')
})

test('select: 上下移动在边界处停住', () => {
  assert.equal(moveSelect(0, -1, 3), 0)
  assert.equal(moveSelect(2, 1, 3), 2)
  assert.equal(moveSelect(1, 1, 3), 2)
  assert.equal(clampSelect(9, 3), 2)
})

test('select: 超出高度时围绕选中项开窗', () => {
  assert.deepEqual(selectWindow(0, 10, 3), { start: 0, end: 3 })
  assert.deepEqual(selectWindow(5, 10, 3), { start: 4, end: 7 })
  assert.deepEqual(selectWindow(9, 10, 3), { start: 7, end: 10 })
})

test('select: 描述以暗色附加在标签后', () => {
  const rows = selectRows({ options: [{ label: 'A', description: '说明' }], index: 0 }, theme)
  assert.equal(rows[0]?.text, '> A  说明')
})

test('select: 输入行排在选项之后，聚焦时显示光标', () => {
  const rows = selectRows(
    {
      options: [{ label: 'A' }, { label: 'B' }],
      index: 2,
      input: { value: '', cursor: 0, placeholder: '_Write your answer here...' },
    },
    theme,
  )

  assert.equal(rows.length, 3)
  assert.equal(rows[2]?.index, 2)
  assert.match(rows[2]?.text ?? '', /^> _/)
})

test('select: 输入行可以替换指定选项并带前缀', () => {
  const rows = selectRows(
    {
      options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }],
      index: 1,
      inputIndex: 1,
      input: { value: 'value', cursor: 5, placeholder: '', prefix: 'B ' },
    },
    theme,
  )

  assert.equal(rows.length, 3)
  assert.equal(rows[1]?.index, 1)
  assert.match(rows[1]?.text ?? '', /^> B value/)
  assert.equal(rows[0]?.text, '  A')
  assert.equal(rows[2]?.text, '  C')
})

test('select: 有宽度时选中行铺底色并补满宽度', () => {
  const painted = createTheme(true, CLAUDE_COLORS, true)
  const [row] = selectRows({ options: [{ label: 'A' }], index: 0, width: 10 }, painted)
  assert.ok(row?.text.includes('\x1b[48;2;48;34;29m'))
  assert.equal(textWidth(stripAnsi(row?.text ?? '')), 10)
  assert.equal(stripAnsi(row?.text ?? ''), '> A       ')
})

test('select: 悬停行用更浅的底色', () => {
  const painted = createTheme(true, CLAUDE_COLORS, true)
  const rows = selectRows(
    { options: [{ label: 'A' }, { label: 'B' }], index: 0, hoverIndex: 1, width: 10 },
    painted,
  )
  assert.ok(rows[1]?.text.includes('\x1b[48;2;32;24;21m'))
  assert.equal(textWidth(stripAnsi(rows[1]?.text ?? '')), 10)
})

test('select: 选中行描述在底色上改用 muted', () => {
  const painted = createTheme(true, CLAUDE_COLORS, true)
  const [row] = selectRows(
    { options: [{ label: 'A', description: '说明' }], index: 0, width: 12 },
    painted,
  )
  assert.ok(row?.text.includes('\x1b[38;2;160;160;160m'))
  assert.equal(stripAnsi(row?.text ?? ''), '> A  说明   ')
})

test('select: showSelection=false 时当前项完全退化为普通行，不再有第二个光标', () => {
  const painted = createTheme(true, CLAUDE_COLORS, true)
  const [row] = selectRows(
    { options: [{ label: 'A' }], index: 0, showSelection: false, width: 10 },
    painted,
  )
  assert.ok(!row?.text.includes('\x1b[48;2;'))
  assert.ok(!row?.text.includes('\x1b[1m'))
  assert.ok(!row?.text.includes('\x1b[7m'))
  assert.equal(stripAnsi(row?.text ?? ''), '  A')
})

test('select: showSelection=false 时悬停也不显示第二个光标', () => {
  const painted = createTheme(true, CLAUDE_COLORS, true)
  const rows = selectRows(
    {
      options: [{ label: 'A' }, { label: 'B' }],
      index: 0,
      hoverIndex: 1,
      showSelection: false,
      width: 10,
    },
    painted,
  )
  assert.ok(!rows[1]?.text.includes('\x1b[48;2;'))
  assert.ok(!rows[1]?.text.includes('\x1b[1m'))
  assert.equal(stripAnsi(rows[1]?.text ?? ''), '  B')
})

test('select: showSelection=false 时输入行也隐藏光标', () => {
  const painted = createTheme(true, CLAUDE_COLORS, true)
  const rows = selectRows(
    {
      options: [{ label: 'A' }],
      index: 1,
      input: { value: 'x', cursor: 0, placeholder: '' },
      showSelection: false,
      width: 10,
    },
    painted,
  )
  assert.ok(!rows[1]?.text.includes('\x1b[7m'))
  assert.ok(!rows[1]?.text.includes('\x1b[48;2;'))
  assert.equal(stripAnsi(rows[1]?.text ?? ''), '  x')
})

test('select: 输入行保留光标并铺底色', () => {
  const painted = createTheme(true, CLAUDE_COLORS, true)
  const rows = selectRows(
    {
      options: [{ label: 'A' }],
      index: 1,
      input: { value: 'x', cursor: 0, placeholder: '' },
      width: 10,
    },
    painted,
  )
  const row = rows[1]
  assert.ok(row?.text.includes('\x1b[48;2;48;34;29m'))
  assert.ok(row?.text.includes('\x1b[7m'))
  assert.ok(row?.text.includes('\x1b[27m'))
  assert.ok(!row?.text.includes('\x1b[0m'))
  assert.equal(textWidth(stripAnsi(row?.text ?? '')), 10)
})
