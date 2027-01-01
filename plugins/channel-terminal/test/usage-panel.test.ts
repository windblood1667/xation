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
  const panel = createUsagePanel(
    client,
    (event) => events.push(event),
    colors,
    () => 8,
    () => 'zh-CN',
  )
  await panel.open(12)
  panel.key({ type: 'right' })
  panel.key({ type: 'enter' })
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.deepEqual(calls, [
    { year: 2026, month: 12, language: 'zh-CN' },
    { date: '2026-12-02', language: 'zh-CN' },
  ])
  assert.equal(panel.click(0), false)
  panel.key({ type: 'escape' })
  assert.equal(panel.click(0), true)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.deepEqual(calls.at(-1), { date: '2026-12-01', language: 'zh-CN' })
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
  } }, (event) => events.push(event), colors, () => 8, () => 'zh-CN')
  await panel.open(2)
  panel.key({ type: 'text', text: ']' })
  assert.deepEqual(calls.at(-1), { year: 2027, month: 1, language: 'zh-CN' })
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
    const panel = createUsagePanel(
      client,
      (event) => events.push(event),
      colors,
      () => 6,
      () => 'zh-CN',
    )
    const opening = panel.open(3)
    if (client === stalled) t.mock.timers.tick(5000)
    await opening
    assert.equal(panel.active, false)
  }
  const messages = events.flatMap((event) =>
    event.type === 'block.append' && event.kind === 'system' ? [event.text] : [],
  )
  assert.match(messages[0] ?? '', /没有安装/)
  assert.match(messages[1] ?? '', /形状不对/)
  assert.match(messages[2] ?? '', /超时/)
})

test('用量面板：英文模式传英文语言并输出英文提示', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 1).getTime() })
  const events: ViewEvent[] = []
  const calls: unknown[] = []
  const client = {
    async call(method: string, payload?: unknown) {
      calls.push(payload)
      return method === 'calendar' ? calendar : { title: 'Details', lines: ['15 tok'], hint: 'Esc' }
    },
  }
  const panel = createUsagePanel(
    client,
    (event) => events.push(event),
    colors,
    () => 8,
    () => 'en',
  )
  await panel.open(0)
  assert.deepEqual(calls[0], { year: 2026, month: 12, language: 'en' })
  panel.key({ type: 'escape' })

  await createUsagePanel(null, (event) => events.push(event), colors, () => 8, () => 'en').open(0)
  const message = events.find((event) => event.type === 'block.append' && event.kind === 'system')
  assert.equal(message?.type, 'block.append')
  if (message?.type === 'block.append' && message.kind === 'system') {
    assert.match(message.text, /Usage calendar plugin is not installed/)
    assert.doesNotMatch(message.text, /\p{Script=Han}/u)
  }
})

test('用量面板：鼠标悬停可重绘，Ctrl+C 与鼠标返回提示都能逐层退出', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 1).getTime() })
  const events: ViewEvent[] = []
  const client = {
    async call(method: string) {
      return method === 'calendar'
        ? calendar
        : {
            title: 'Details',
            lines: ['15 tok'],
            hint: 'Esc or click here to return to the calendar',
          }
    },
  }
  const panel = createUsagePanel(client, (event) => events.push(event), colors, () => 8, () => 'en')
  await panel.open(4)

  const scrollEvents = events.filter((event) => event.type === 'scroll').length
  assert.equal(panel.hover(0), true)
  assert.equal(panel.hover(0), false)
  assert.equal(panel.hover(null), true)
  assert.equal(events.filter((event) => event.type === 'scroll').length, scrollEvents)

  panel.key({ type: 'enter' })
  await new Promise<void>((resolve) => setImmediate(resolve))
  const detail = events.filter((event) => event.type === 'modal').at(-1)
  assert.equal(detail?.type === 'modal' ? detail.modal?.dismissible : false, true)

  panel.key({ type: 'ctrl-c' })
  const back = events.filter((event) => event.type === 'modal').at(-1)
  assert.equal(back?.type === 'modal' ? back.modal?.title : null, calendar.title)
  assert.equal(panel.active, true)

  panel.key({ type: 'ctrl-c' })
  assert.equal(panel.active, false)
  assert.deepEqual(events.at(-1), { type: 'scroll', scroll: 4 })
})
