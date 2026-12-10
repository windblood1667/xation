import { test } from 'node:test'
import assert from 'node:assert/strict'

import { clampSelect, moveSelect, selectRows, selectWindow } from '../src/select.ts'
import { createTheme } from '../src/theme.ts'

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
