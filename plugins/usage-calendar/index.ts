import { serve, xationHome } from '../../sdk/src/index.ts'
import {
  buildCalendar,
  buildDetails,
  loadMonth,
  recordTool,
  recordUsage,
  usageFile,
} from './store.ts'
import type { ToolEvent, UsageEvent } from './store.ts'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

let lastError: string | null = null

function calendarError(error: unknown, year: number, month: number): Error {
  return new Error(
    `读取用量失败：${messageOf(error)}。下一步：检查 ${usageFile(xationHome(), year, month)} 是否是合法 JSON`,
  )
}

const runtime = await serve({
  name: 'usage-calendar',
  version: '0.0.1',
  provides: { 'usage-calendar': '1.0.0' },
  requires: { events: '^1.0.0' },
  methods: {
    calendar: (payload) => {
      const input = (payload ?? {}) as {
        year?: unknown
        month?: unknown
        selected?: unknown
      }
      const now = new Date()
      const year = Number.isInteger(input.year) ? Number(input.year) : now.getFullYear()
      const month = Number.isInteger(input.month) ? Number(input.month) : now.getMonth() + 1
      const selected =
        typeof input.selected === 'string'
          ? input.selected
          : `${year}-${String(month).padStart(2, '0')}-01`

      try {
        const panel = buildCalendar(loadMonth(xationHome(), year, month), year, month, selected)
        return lastError === null
          ? panel
          : { ...panel, lines: [...panel.lines, `记录警告：${lastError}`] }
      } catch (error) {
        throw calendarError(error, year, month)
      }
    },

    details: (payload) => {
      const date = (payload as { date?: unknown } | null)?.date
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new Error('没有指定日期。下一步：先从日历里选一天')
      }
      const year = Number(date.slice(0, 4))
      const month = Number(date.slice(5, 7))

      try {
        const panel = buildDetails(loadMonth(xationHome(), year, month), date)
        return lastError === null
          ? panel
          : { ...panel, lines: [...panel.lines, `记录警告：${lastError}`] }
      } catch (error) {
        throw calendarError(error, year, month)
      }
    },
  },
})

const events = runtime.client('events')

void (async () => {
  for await (const event of events.stream('subscribe', { topics: ['usage', 'tool.after'] })) {
    const record = (event ?? {}) as { topic?: unknown; payload?: unknown }
    const topic = String(record.topic ?? '')
    const payload = (record.payload ?? {}) as Record<string, unknown>
    try {
      if (topic === 'usage') {
        recordUsage(xationHome(), payload as UsageEvent)
      } else if (topic === 'tool.after') {
        recordTool(xationHome(), payload as ToolEvent)
      }
      lastError = null
    } catch (error) {
      lastError = messageOf(error)
    }
  }
})()
