import { serve, xationHome } from '../../sdk/src/index.ts'
import { parseUsageLanguage, usageCopy } from './copy.ts'
import type { UsageLanguage } from './copy.ts'
import {
  buildCalendar,
  buildDetails,
  loadMonth,
  recordTool,
  recordUsage,
  usageFile,
} from './store.ts'
import { UsageCalendarError } from './store.ts'
import type { ToolEvent, UsageEvent } from './store.ts'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

let lastError: string | null = null

function calendarError(
  error: unknown,
  year: number,
  month: number,
  language: UsageLanguage,
): Error {
  return new UsageCalendarError(
    usageCopy(language).readFailed(
      messageOf(error),
      usageFile(xationHome(), year, month),
    ),
  )
}

function languageOf(payload: unknown): UsageLanguage {
  return parseUsageLanguage((payload as { language?: unknown } | null)?.language) ?? 'en'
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
        language?: unknown
      }
      const language = languageOf(input)
      const copy = usageCopy(language)
      const now = new Date()
      const year = Number.isInteger(input.year) ? Number(input.year) : now.getFullYear()
      const month = Number.isInteger(input.month) ? Number(input.month) : now.getMonth() + 1
      try {
        const panel = buildCalendar(
          loadMonth(xationHome(), year, month, language),
          year,
          month,
          language,
        )
        return lastError === null
          ? panel
          : { ...panel, warning: copy.recordWarning(lastError) }
      } catch (error) {
        throw calendarError(error, year, month, language)
      }
    },

    details: (payload) => {
      const input = (payload ?? {}) as { date?: unknown; language?: unknown }
      const language = languageOf(input)
      const copy = usageCopy(language)
      const date = input.date
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new UsageCalendarError(copy.missingDate)
      }
      const year = Number(date.slice(0, 4))
      const month = Number(date.slice(5, 7))

      try {
        const panel = buildDetails(
          loadMonth(xationHome(), year, month, language),
          date,
          language,
        )
        return lastError === null
          ? panel
          : { ...panel, warning: copy.recordWarning(lastError) }
      } catch (error) {
        throw calendarError(error, year, month, language)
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
