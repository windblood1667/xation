import { test } from 'node:test'
import assert from 'node:assert/strict'

import { CLAUDE_COLORS, createTheme, stripAnsi, textWidth } from '../../../tui/src/index.ts'
import { renderUsageCalendar } from '../usage-view.ts'
import type { UsageCalendarPanel } from '../usage-view.ts'

const panel: UsageCalendarPanel = {
  title: '用量日历 2026-12',
  hint: '←→↑↓ 选日 · Enter 明细 · [ ] 换月 · Esc 关闭',
  weekdays: ['一', '二', '三', '四', '五', '六', '日'],
  summary: '本月 · 输入 10 tok · 输出 5 tok · 工具 1 次',
  empty: false,
  cells: [
    { date: '2026-12-01', day: 1, row: 1, col: 0, intensity: 0 },
    { date: '2026-12-02', day: 2, row: 1, col: 1, intensity: 2 },
    { date: '2026-12-03', day: 3, row: 1, col: 2, intensity: 4 },
  ],
}

const plain = createTheme(false)
const painted = createTheme(true, CLAUDE_COLORS, true)

test('usage-view: 网格只显示日号，不含旧密度字符或星号', () => {
  const lines = renderUsageCalendar(panel, plain, '2026-12-02', '2026-12-03', 'zh-CN')
  const grid = lines.slice(1, 7).join('\n')
  for (const glyph of ['*', '·', '░', '▒', '▓', '█']) {
    assert.ok(!grid.includes(glyph), `网格不应包含 ${glyph}`)
  }
  assert.ok(grid.includes(' 1'))
  assert.ok(grid.includes(' 2'))
  assert.ok(grid.includes(' 3'))
})

test('usage-view: 每周固定 28 列，汇总与图例在网格之后', () => {
  const lines = renderUsageCalendar(panel, plain, '2026-12-02', '2026-12-03', 'zh-CN')
  assert.equal(lines.length, 10)
  for (const line of lines.slice(0, 7)) {
    assert.equal(textWidth(stripAnsi(line)), 28)
  }
  assert.ok(lines[7]?.includes('本月 · 输入 10 tok'))
  assert.ok(lines[8]?.includes('底色越深，用量越大'))
  assert.ok(lines[9]?.includes('Enter 明细'))
})

test('usage-view: 背景强度、今天与选中使用不同底色', () => {
  const lines = renderUsageCalendar(panel, painted, '2026-12-01', '2026-12-03', 'zh-CN')
  const week = lines[1] ?? ''
  assert.ok(week.includes('48;2;56;39;33'), '第 2 档底色')
  assert.ok(week.includes('48;2;90;58;46'), '第 4 档底色')
  assert.ok(week.includes('38;2;255;193;107'), '今天用高亮色')
  assert.ok(week.includes('48;2;48;34;29'), '选中格用更强底色')
})

test('usage-view: 鼠标悬停的日期单独高亮，不改变选中项', () => {
  const lines = renderUsageCalendar(
    panel,
    painted,
    '2026-12-01',
    '2026-12-03',
    'zh-CN',
    '2026-12-02',
  )
  const week = lines[1] ?? ''
  assert.ok(week.includes(painted.selection(painted.bold('  1'))))
  assert.ok(week.includes(painted.hover(painted.bold(painted.accent('  2')))))
})

test('usage-view: 月度汇总中的 tok 使用品牌色', () => {
  const lines = renderUsageCalendar(panel, painted, '2026-12-02', '2026-12-03', 'zh-CN')
  const summary = lines[7] ?? ''
  assert.ok(summary.includes(painted.accent('10 tok')))
  assert.ok(summary.includes(painted.accent('5 tok')))
})

test('usage-view: 空月份在网格后给出空状态，警告单独显示', () => {
  const empty = renderUsageCalendar(
    {
      ...panel,
      empty: true,
      cells: [],
      warning: '记录警告：用量文件只读',
    },
    plain,
    '2026-12-02',
    '2026-12-03',
    'zh-CN',
  )
  const emptyIndex = empty.findIndex((line) => line.includes('（本月暂无用量）'))
  assert.ok(emptyIndex >= 7)
  assert.ok(empty.some((line) => line.includes('记录警告：用量文件只读')))
})

test('usage-view: 英文模式使用英文空状态和图例', () => {
  const lines = renderUsageCalendar(
    {
      title: 'Usage calendar 2026-12',
      hint: '←→↑↓ Day · Enter Details · [ ] Month · Esc Close',
      weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      summary: 'This month · Input 10 tok · Output 5 tok · Tools 1',
      empty: true,
      cells: [],
    },
    plain,
    '2026-12-02',
    '2026-12-03',
    'en',
  )
  assert.ok(lines.some((line) => line.includes('No usage this month')))
  assert.ok(lines.some((line) => line.includes('Darker background')))
  assert.doesNotMatch(lines.join('\n'), /\p{Script=Han}/u)
})
