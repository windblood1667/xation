import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  buildCalendar,
  buildDetails,
  loadMonth,
  recordTool,
  recordUsage,
} from '../store.ts'

test('usage-calendar: 按天聚合输入/输出、会话、模型和工具', () => {
  const home = mkdtempSync(join(tmpdir(), 'xation-usage-'))
  try {
    const at = new Date(2026, 11, 11, 10, 0).getTime()
    recordUsage(home, {
      at,
      sessionId: 's1',
      model: 'm1',
      inputTokens: 10,
      outputTokens: 5,
    })
    recordUsage(home, {
      at,
      sessionId: 's2',
      model: 'm1',
      inputTokens: 2,
      outputTokens: 1,
    })
    recordTool(home, { at, name: 'read' })
    recordTool(home, { at, name: 'read' })
    recordTool(home, { at, name: 'write' })

    const month = loadMonth(home, 2026, 12)
    const day = month.days['2026-12-11']
    assert.equal(day?.input, 12)
    assert.equal(day?.output, 6)
    assert.equal(day?.sessions['s1']?.input, 10)
    assert.equal(day?.models['m1']?.output, 6)
    assert.equal(day?.tools['read'], 2)
    assert.equal(day?.tools['write'], 1)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('usage-calendar: 日历按周排列，用量有强度，月份有汇总', () => {
  const usage = {
    days: {
      '2026-12-11': {
        input: 10,
        output: 5,
        sessions: {},
        models: {},
        tools: {},
      },
    },
  }
  const panel = buildCalendar(usage, 2026, 12, 'zh-CN')
  assert.equal(panel.cells.length, 31)
  assert.equal(panel.weekdays.length, 7)
  assert.equal(panel.empty, false)
  assert.ok(panel.summary.includes('本月 · 输入 10 tok'))
  assert.equal(panel.cells[0]?.date, '2026-12-01')
  assert.equal(panel.cells[0]?.day, 1)
  const day = panel.cells.find((cell) => cell.date === '2026-12-11')
  assert.equal(day?.day, 11)
  assert.equal(day?.intensity, 4)
  assert.ok(!('lines' in panel))
})

test('usage-calendar: 空月份给出明确空状态', () => {
  const panel = buildCalendar({ days: {} }, 2026, 12, 'zh-CN')
  assert.equal(panel.empty, true)
  assert.equal(panel.summary, '本月 · 输入 0 tok · 输出 0 tok · 工具 0 次')
  assert.ok(panel.cells.every((cell) => cell.intensity === 0))
})

test('usage-calendar: 用量按四档强度映射', () => {
  const day = (input: number): { input: number; output: number; sessions: {}; models: {}; tools: {} } => ({
    input,
    output: 0,
    sessions: {},
    models: {},
    tools: {},
  })
  const panel = buildCalendar(
    {
      days: {
        '2026-12-01': day(1),
        '2026-12-02': day(2),
        '2026-12-03': day(3),
        '2026-12-04': day(4),
      },
    },
    2026,
    12,
  )

  for (const [date, level] of [
    ['2026-12-01', 1],
    ['2026-12-02', 2],
    ['2026-12-03', 3],
    ['2026-12-04', 4],
  ] as const) {
    assert.equal(panel.cells.find((cell) => cell.date === date)?.intensity, level)
  }
})

test('usage-calendar: 某天没有记录时明细给空状态，有记录时列出会话/模型/工具', () => {
  const empty = buildDetails({ days: {} }, '2026-12-11', 'zh-CN')
  assert.ok(empty.lines.some((line) => line.includes('没有记录')))

  const details = buildDetails(
    {
      days: {
        '2026-12-11': {
          input: 12,
          output: 6,
          sessions: { s1: { input: 10, output: 5 } },
          models: { m1: { input: 12, output: 6 } },
          tools: { read: 2 },
        },
      },
    },
    '2026-12-11',
    'zh-CN',
  )
  assert.ok(details.lines.some((line) => line.includes('合计：输入 12 tok')))
  assert.ok(details.lines.some((line) => line.includes('s1')))
  assert.ok(details.lines.some((line) => line.includes('m1')))
  assert.ok(details.lines.some((line) => line.includes('read 2')))
})

test('usage-calendar: 英文模式不输出中文', () => {
  const panel = buildCalendar(
    {
      days: {
        '2026-12-11': {
          input: 10,
          output: 5,
          sessions: {},
          models: {},
          tools: {},
        },
      },
    },
    2026,
    12,
    'en',
  )
  assert.match(panel.summary, /This month · Input 10 tok/)
  assert.equal(panel.weekdays[0], 'Mon')
  assert.doesNotMatch(JSON.stringify(panel), /\p{Script=Han}/u)

  const details = buildDetails(
    {
      days: {
        '2026-12-11': {
          input: 12,
          output: 6,
          sessions: { s1: { input: 10, output: 5 } },
          models: { m1: { input: 12, output: 6 } },
          tools: { read: 2 },
        },
      },
    },
    '2026-12-11',
    'en',
  )
  assert.doesNotMatch(JSON.stringify(details), /\p{Script=Han}/u)
})

test('usage-calendar: 聚合读写缓存并在中英文日历汇总和明细中展示命中率', () => {
  const home = mkdtempSync(join(tmpdir(), 'xation-usage-cache-'))
  try {
    const at = new Date(2026, 11, 11, 10, 0).getTime()
    recordUsage(home, {
      at,
      sessionId: 's1',
      model: 'claude',
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 60,
      cacheWriteTokens: 15,
    })
    recordUsage(home, {
      at,
      sessionId: 's1',
      model: 'claude',
      inputTokens: 100,
      outputTokens: 10,
      cacheReadTokens: 40,
      cacheWriteTokens: 5,
    })

    const month = loadMonth(home, 2026, 12)
    const zhPanel = buildCalendar(month, 2026, 12, 'zh-CN')
    assert.match(zhPanel.summary, /缓存命中 50%（读 100 · 写 20 tok）/)

    const enPanel = buildCalendar(month, 2026, 12, 'en')
    assert.match(enPanel.summary, /Cache 50% hit \(read 100 · write 20 tok\)/)
    assert.doesNotMatch(JSON.stringify(enPanel), /\p{Script=Han}/u)

    const zhDetails = buildDetails(month, '2026-12-11', 'zh-CN')
    assert.ok(zhDetails.lines.some((line) => line.includes('缓存命中 50%')))

    const enDetails = buildDetails(month, '2026-12-11', 'en')
    assert.ok(enDetails.lines.some((line) => line.includes('Cache 50% hit')))
    assert.doesNotMatch(JSON.stringify(enDetails), /\p{Script=Han}/u)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

