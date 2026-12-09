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
