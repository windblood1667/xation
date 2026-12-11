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

test('usage-calendar: 日历按周排列，选中日有标记，月份有汇总', () => {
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
  const panel = buildCalendar(usage, 2026, 12, '2026-12-11')
  assert.equal(panel.cells.length, 31)
  assert.ok(panel.lines.some((line) => line.includes('11*')))
  assert.ok(panel.lines.some((line) => line.includes('本月：输入 10 tok')))
  assert.equal(panel.cells[0]?.date, '2026-12-01')
})

test('usage-calendar: 空月份给出明确空状态', () => {
  const panel = buildCalendar({ days: {} }, 2026, 12, '2026-12-11')
  assert.ok(panel.lines.some((line) => line.includes('还没有用量记录')))
})

test('usage-calendar: 某天没有记录时明细给空状态，有记录时列出会话/模型/工具', () => {
  const empty = buildDetails({ days: {} }, '2026-12-11')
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
  )
  assert.ok(details.lines.some((line) => line.includes('合计：输入 12 tok')))
  assert.ok(details.lines.some((line) => line.includes('s1')))
  assert.ok(details.lines.some((line) => line.includes('m1')))
  assert.ok(details.lines.some((line) => line.includes('read 2')))
})
