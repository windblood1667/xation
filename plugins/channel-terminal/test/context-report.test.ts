import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildContextReport, compactionLinePercent } from '../context-report.ts'

const base = {
  pct: 50,
  window: 1000,
  sessionInput: 100,
  sessionOutput: 50,
  estimates: { user: 10, assistant: 20, thinking: 5, tool: 3, system: 2 },
  autocompact: { mode: 'percent' as const, percent: 80, tokens: 100000 },
}

test('context-report: 有真实用量时显示窗口、已用、剩余和阈值', () => {
  const report = buildContextReport(base, 'zh-CN')
  assert.ok(report.occupancy.some((line) => line.includes('50%')))
  assert.ok(report.occupancy.some((line) => line.includes('已用：500 tok')))
  assert.ok(report.occupancy.some((line) => line.includes('剩余：500 tok')))
  assert.ok(report.occupancy.some((line) => line.includes('80%')))
  assert.ok(report.details.some((line) => line.includes('按消息估算：合计 40 tok')))
  assert.ok(report.details.some((line) => line.includes('会话累计：输入 100 tok · 输出 50 tok')))
})

test('context-report: 没有真实用量时明确标注估算', () => {
  const report = buildContextReport({ ...base, pct: null }, 'zh-CN')
  assert.ok(report.occupancy.some((line) => line.includes('未知')))
  assert.ok(report.details.some((line) => line.includes('估算')))
})

test('context-report: 窗口未知时百分比阈值明确不生效', () => {
  const report = buildContextReport({ ...base, pct: null, window: 0 }, 'zh-CN')
  assert.ok(report.occupancy.some((line) => line.includes('窗口未知')))
  assert.ok(report.occupancy.some((line) => line.includes('不生效')))
})

test('context-report: 自动压缩支持 token 与关闭', () => {
  const tokens = buildContextReport({
    ...base,
    autocompact: { mode: 'tokens', percent: 80, tokens: 120000 },
  }, 'zh-CN')
  assert.ok(tokens.occupancy.some((line) => line.includes('120000')))
  const off = buildContextReport({
    ...base,
    autocompact: { mode: 'off', percent: 80, tokens: 120000 },
  }, 'zh-CN')
  assert.ok(off.occupancy.some((line) => line.includes('关闭')))
})

test('context-report: 英文界面输出英文条款', () => {
  const report = buildContextReport(base, 'en')
  const all = [...report.occupancy, ...report.details].join('\n')
  assert.match(all, /Used: 500 tok/)
  assert.match(all, /Auto-compaction: 80%/)
  assert.doesNotMatch(all, /\p{Script=Han}/u)
})

test('context-report: 危险压缩线按实际百分比或 token 阈值换算', () => {
  assert.equal(compactionLinePercent(null, 100_000), 80)
  assert.equal(compactionLinePercent({ mode: 'off', percent: '70', tokens: '50000' }, 100_000), null)
  assert.equal(compactionLinePercent({ mode: 'percent', percent: '72' }, 100_000), 72)
  assert.equal(compactionLinePercent({ mode: 'tokens', tokens: '50000' }, 100_000), 50)
  assert.equal(compactionLinePercent({ mode: 'tokens', tokens: '50000' }, 0), null)
})
