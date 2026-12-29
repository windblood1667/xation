import fs from 'node:fs'
import path from 'node:path'
import { usageCopy } from './copy.ts'
import type { UsageCopy, UsageLanguage } from './copy.ts'

export class UsageCalendarError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UsageCalendarError'
  }
}

export interface TokenPair {
  readonly input: number
  readonly output: number
}

export interface DayUsage {
  readonly input: number
  readonly output: number
  readonly cacheRead?: number
  readonly cacheWrite?: number
  readonly sessions: Readonly<Record<string, TokenPair>>
  readonly models: Readonly<Record<string, TokenPair>>
  readonly tools: Readonly<Record<string, number>>
}

export interface MonthUsage {
  readonly days: Readonly<Record<string, DayUsage>>
}

export interface UsageEvent {
  readonly at?: unknown
  readonly sessionId?: unknown
  readonly model?: unknown
  readonly inputTokens?: unknown
  readonly outputTokens?: unknown
  readonly cacheReadTokens?: unknown
  readonly cacheWriteTokens?: unknown
}

export interface ToolEvent {
  readonly at?: unknown
  readonly name?: unknown
}

export type CalendarIntensity = 0 | 1 | 2 | 3 | 4

export interface CalendarCell {
  readonly date: string
  readonly day: number
  readonly row: number
  readonly col: number
  readonly intensity: CalendarIntensity
}

export interface CalendarPanel {
  readonly title: string
  readonly hint: string
  readonly weekdays: readonly string[]
  readonly summary: string
  readonly empty: boolean
  readonly cells: readonly CalendarCell[]
  readonly warning?: string
}

export interface DetailPanel {
  readonly title: string
  readonly lines: readonly string[]
  readonly hint: string
  readonly warning?: string
}

const EMPTY_DAY: DayUsage = {
  input: 0,
  output: 0,
  sessions: {},
  models: {},
  tools: {},
}

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

function stringOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`
}

export function dayKey(at: number): string {
  const date = new Date(at)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function usageFile(home: string, year: number, month: number): string {
  return path.join(home, 'usage', `${monthKey(year, month)}.json`)
}

export function loadMonth(
  home: string,
  year: number,
  month: number,
  language: UsageLanguage = 'en',
): MonthUsage {
  const file = usageFile(home, year, month)
  if (!fs.existsSync(file)) return { days: {} }
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new UsageCalendarError(usageCopy(language).fileNotObject(file))
  }
  const days = (parsed as { days?: unknown }).days
  if (days === null || typeof days !== 'object' || Array.isArray(days)) {
    return { days: {} }
  }
  return { days: days as Record<string, DayUsage> }
}

function saveMonth(home: string, year: number, month: number, usage: MonthUsage): void {
  const file = usageFile(home, year, month)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp`
  fs.writeFileSync(temp, `${JSON.stringify(usage, null, 2)}\n`, 'utf8')
  fs.renameSync(temp, file)
}

function addPair(
  map: Readonly<Record<string, TokenPair>>,
  key: string,
  input: number,
  output: number,
): Record<string, TokenPair> {
  const current = map[key] ?? { input: 0, output: 0 }
  return {
    ...map,
    [key]: {
      input: current.input + input,
      output: current.output + output,
    },
  }
}

export function recordUsage(home: string, event: UsageEvent): void {
  const at = typeof event.at === 'number' ? event.at : Date.now()
  const date = new Date(at)
  const year = date.getFullYear()
  const month = date.getMonth() + 1
  const key = dayKey(at)
  const input = numberOrZero(event.inputTokens)
  const output = numberOrZero(event.outputTokens)
  const cacheRead = numberOrZero(event.cacheReadTokens)
  const cacheWrite = numberOrZero(event.cacheWriteTokens)
  const sessionId = stringOrEmpty(event.sessionId)
  const model = stringOrEmpty(event.model)

  const monthUsage = loadMonth(home, year, month)
  const day = monthUsage.days[key] ?? EMPTY_DAY
  const nextCacheRead = (day.cacheRead ?? 0) + cacheRead
  const nextCacheWrite = (day.cacheWrite ?? 0) + cacheWrite
  const updated: DayUsage = {
    input: day.input + input,
    output: day.output + output,
    ...(nextCacheRead > 0 ? { cacheRead: nextCacheRead } : {}),
    ...(nextCacheWrite > 0 ? { cacheWrite: nextCacheWrite } : {}),
    sessions:
      sessionId.length === 0 ? day.sessions : addPair(day.sessions, sessionId, input, output),
    models: model.length === 0 ? day.models : addPair(day.models, model, input, output),
    tools: day.tools,
  }

  saveMonth(home, year, month, { days: { ...monthUsage.days, [key]: updated } })
}

export function recordTool(home: string, event: ToolEvent): void {
  const at = typeof event.at === 'number' ? event.at : Date.now()
  const date = new Date(at)
  const year = date.getFullYear()
  const month = date.getMonth() + 1
  const key = dayKey(at)
  const name = stringOrEmpty(event.name)
  if (name.length === 0) return

  const monthUsage = loadMonth(home, year, month)
  const day = monthUsage.days[key] ?? EMPTY_DAY
  const updated: DayUsage = {
    ...day,
    tools: { ...day.tools, [name]: (day.tools[name] ?? 0) + 1 },
  }
  saveMonth(home, year, month, { days: { ...monthUsage.days, [key]: updated } })
}

function intensity(total: number, max: number): CalendarIntensity {
  if (total <= 0 || max <= 0) return 0
  const ratio = total / max
  if (ratio <= 0.25) return 1
  if (ratio <= 0.5) return 2
  if (ratio <= 0.75) return 3
  return 4
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

function dayDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function buildCalendar(
  usage: MonthUsage,
  year: number,
  month: number,
  language: UsageLanguage = 'en',
): CalendarPanel {
  const copy = usageCopy(language)
  const totals = Object.values(usage.days).map((day) => day.input + day.output)
  const max = totals.length === 0 ? 0 : Math.max(...totals)
  const totalInput = Object.values(usage.days).reduce((sum, day) => sum + day.input, 0)
  const totalOutput = Object.values(usage.days).reduce((sum, day) => sum + day.output, 0)
  const totalCacheRead = Object.values(usage.days).reduce(
    (sum, day) => sum + (day.cacheRead ?? 0),
    0,
  )
  const totalCacheWrite = Object.values(usage.days).reduce(
    (sum, day) => sum + (day.cacheWrite ?? 0),
    0,
  )
  const totalTools = Object.values(usage.days).reduce(
    (sum, day) => sum + Object.values(day.tools).reduce((inner, count) => inner + count, 0),
    0,
  )
  const baseSummary = copy.summary(totalInput, totalOutput, totalTools)
  const monthHitPct = totalInput > 0 ? Math.round((totalCacheRead / totalInput) * 100) : 0
  const summary =
    totalCacheRead > 0 || totalCacheWrite > 0
      ? `${baseSummary} · ${copy.cacheSummary(totalCacheRead, totalCacheWrite, monthHitPct)}`
      : baseSummary

  const firstWeekday = (new Date(year, month - 1, 1).getDay() + 6) % 7
  const count = daysInMonth(year, month)
  const cells: CalendarCell[] = []

  for (let week = 0; week < 6; week += 1) {
    for (let col = 0; col < 7; col += 1) {
      const day = week * 7 + col - firstWeekday + 1
      if (day < 1 || day > count) continue
      const date = dayDate(year, month, day)
      const value = usage.days[date]
      const total = value === undefined ? 0 : value.input + value.output
      cells.push({ date, day, row: week + 1, col, intensity: intensity(total, max) })
    }
  }

  return {
    title: copy.calendarTitle(monthKey(year, month)),
    hint: copy.calendarHint,
    weekdays: [...copy.weekdays],
    summary,
    empty: Object.keys(usage.days).length === 0,
    cells,
  }
}

function pairLine(copy: UsageCopy, label: string, pair: TokenPair): string {
  return copy.pair(label, pair.input, pair.output)
}

export function buildDetails(
  usage: MonthUsage,
  date: string,
  language: UsageLanguage = 'en',
): DetailPanel {
  const copy = usageCopy(language)
  const day = usage.days[date]
  if (day === undefined) {
    return {
      title: copy.detailTitle(date),
      lines: [copy.noRecords],
      hint: copy.detailHint,
    }
  }

  const lines = [pairLine(copy, copy.total, { input: day.input, output: day.output })]
  const dayCacheRead = day.cacheRead ?? 0
  const dayCacheWrite = day.cacheWrite ?? 0
  if (dayCacheRead > 0 || dayCacheWrite > 0) {
    const dayHitPct = day.input > 0 ? Math.round((dayCacheRead / day.input) * 100) : 0
    lines.push(copy.cacheSummary(dayCacheRead, dayCacheWrite, dayHitPct))
  }
  const sessions = Object.entries(day.sessions)
  lines.push(
    sessions.length === 0
      ? copy.sessionsNone
      : copy.sessions(
          sessions.length,
          sessions
            .map(([id, pair]) => copy.pairEntry(id, pair.input, pair.output))
            .join(copy.listSeparator),
        ),
  )
  const models = Object.entries(day.models)
  lines.push(
    models.length === 0
      ? copy.modelsNone
      : copy.models(
          models
            .map(([name, pair]) => copy.pairEntry(name, pair.input, pair.output))
            .join(copy.listSeparator),
        ),
  )
  const tools = Object.entries(day.tools)
  lines.push(
    tools.length === 0
      ? copy.toolsNone
      : copy.tools(
          tools.reduce((sum, [, count]) => sum + count, 0),
          tools
            .map(([name, count]) => copy.toolEntry(name, count))
            .join(copy.listSeparator),
        ),
  )
  return {
    title: copy.detailTitle(date),
    lines,
    hint: copy.detailHint,
  }
}
