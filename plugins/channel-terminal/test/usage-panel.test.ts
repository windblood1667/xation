import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTheme } from '../../../tui/src/index.ts'
import type { ViewEvent } from '../../../tui/src/index.ts'
import { createUsagePanel } from '../usage-panel.ts'

const calendar = {
  title: 'December', hint: 'Enter', summary: '15 tok', empty: false,
  weekdays: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'],
  cells: [1, 2].map((day) => ({ date: `2026-12-0${day}`, day, row: 1, col: day, intensity: 1 })),
}
const colors = () => createTheme(false)

test('用量面板：同月选日不重读，键盘和鼠标打开明细，退出恢复原滚动位置', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 1).getTime() })
  const events: ViewEvent[] = []
  const calls: unknown[] = []
  const client = {
    async call(method: string, payload?: unknown) {
      calls.push(payload)
      return method === 'calendar' ? calendar : { title: 'Details', lines: ['15 tok'], hint: 'Esc' }
    },
  }
  const panel = createUsagePanel(client, (event) => events.push(event), colors, () => 8)
  await panel.open(12)
  panel.key({ type: 'right' })
  panel.key({ type: 'enter' })
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.deepEqual(calls, [{ year: 2026, month: 12 }, { date: '2026-12-02' }])
  assert.equal(panel.click(0), false)
  panel.key({ type: 'escape' })
  assert.equal(panel.click(0), true)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.deepEqual(calls.at(-1), { date: '2026-12-01' })
  panel.key({ type: 'escape' })
  panel.key({ type: 'escape' })
  assert.equal(panel.active, false)
  assert.deepEqual(events.slice(-2), [{ type: 'modal', modal: null }, { type: 'scroll', scroll: 12 }])
})

test('用量面板：跨年翻月，关闭后忽略迟到回复', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 1).getTime() })
  let reply: ((value: unknown) => void) | undefined
  const delayed = new Promise<unknown>((resolve) => { reply = resolve })
  const events: ViewEvent[] = []
  const calls: unknown[] = []
  const panel = createUsagePanel({ call(_method, payload) {
    calls.push(payload)
    return calls.length === 1 ? Promise.resolve(calendar) : delayed
  } }, (event) => events.push(event), colors, () => 8)
  await panel.open(2)
  panel.key({ type: 'text', text: ']' })
  assert.deepEqual(calls.at(-1), { year: 2027, month: 1 })
  panel.key({ type: 'escape' })
  assert.ok(reply)
  reply(calendar)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(panel.active, false)
  assert.deepEqual(events.at(-1), { type: 'scroll', scroll: 2 })
})

test('用量面板：缺失、畸形和超时均有提示，不占用输入', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events: ViewEvent[] = []
  const stalled = { call: () => new Promise<unknown>(() => {}) }
  for (const client of [null, { call: async () => ({ ...calendar, cells: [null] }) }, stalled]) {
    const panel = createUsagePanel(client, (event) => events.push(event), colors, () => 6)
    const opening = panel.open(3)
    if (client === stalled) t.mock.timers.tick(5000)
    await opening
    assert.equal(panel.active, false)
  }
  const messages = events.flatMap((event) => event.type === 'system' ? [event.text] : [])
  assert.match(messages[0] ?? '', /没有安装/)
  assert.match(messages[1] ?? '', /形状不对/)
  assert.match(messages[2] ?? '', /超时/)
})
