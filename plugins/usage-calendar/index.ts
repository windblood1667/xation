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
import type { UiActionRequest } from './contracts/ui/types.ts'
import { consumeUsageEvents } from './watch.ts'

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
  requires: { events: '^0.0.1' },
  optionalRequires: { 'ui-hub': '^0.0.1' },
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
const ui = runtime.has('ui-hub') ? runtime.client('ui-hub') : null
const UI_OWNER = 'usage-calendar'
const UI_COMPONENT = 'usage-calendar.month'

function reportUiError(error: unknown): void {
  process.stderr.write(`usage-calendar UI: ${messageOf(error)}\n`)
}

async function publishUi(): Promise<void> {
  if (ui === null) return
  const now = new Date()
  const days = Object.keys(loadMonth(xationHome(), now.getFullYear(), now.getMonth() + 1).days).length
  await ui.call('registerComponent', {
    owner: UI_OWNER,
    component: {
      id: UI_COMPONENT,
      title: 'Usage this month',
      body: `${days} active ${days === 1 ? 'day' : 'days'}`,
      actions: [{ id: 'refresh', label: 'Refresh' }],
    },
  })
  await ui.call('registerVariable', {
    owner: UI_OWNER,
    variable: { id: 'usage-calendar.activeDays', value: String(days) },
  })
}

if (ui !== null) {
  void publishUi().catch(reportUiError)
  void (async () => {
    try {
      for await (const value of ui.stream(
        'watchOwner',
        { owner: UI_OWNER },
        { timeoutMs: 2_000_000_000 },
      )) {
        const request = value as UiActionRequest
        if (request.componentId === UI_COMPONENT && request.actionId === 'refresh') {
          await publishUi()
        }
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      reportUiError(error)
    }
  })()
}

void consumeUsageEvents(
  events.stream('subscribe', { topics: ['usage', 'tool.after'] }),
  (record) => {
    if (record.topic === 'usage') {
      recordUsage(xationHome(), record.payload as UsageEvent)
      void publishUi().catch(reportUiError)
    } else {
      recordTool(xationHome(), record.payload as ToolEvent)
      void publishUi().catch(reportUiError)
    }
    lastError = null
  },
  (error) => {
    lastError = messageOf(error)
  },
)
