import fs from 'node:fs'
import path from 'node:path'

export interface TokenPair {
  readonly input: number
  readonly output: number
}

export interface DayUsage {
  readonly input: number
  readonly output: number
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
}

export interface ToolEvent {
  readonly at?: unknown
  readonly name?: unknown
}

export interface CalendarCell {
  readonly date: string
  readonly row: number
  readonly col: number
}

export interface CalendarPanel {
  readonly title: string
  readonly lines: readonly string[]
  readonly hint: string
  readonly cells: readonly CalendarCell[]
}

export interface DetailPanel {
  readonly title: string
  readonly lines: readonly string[]
  readonly hint: string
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

export function loadMonth(home: string, year: number, month: number): MonthUsage {
  const file = usageFile(home, year, month)
  if (!fs.existsSync(file)) return { days: {} }
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`用量文件不是对象：${file}。下一步：备份后删除或修正该文件`)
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
  const sessionId = stringOrEmpty(event.sessionId)
  const model = stringOrEmpty(event.model)

  const monthUsage = loadMonth(home, year, month)
  const day = monthUsage.days[key] ?? EMPTY_DAY
  const updated: DayUsage = {
    input: day.input + input,
    output: day.output + output,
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

function density(total: number, max: number): string {
  if (total <= 0 || max <= 0) return '·'
  const ratio = total / max
  if (ratio <= 0.25) return '░'
  if (ratio <= 0.5) return '▒'
  if (ratio <= 0.75) return '▓'
  return '█'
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
  selected: string,
): CalendarPanel {
  const totals = Object.values(usage.days).map((day) => day.input + day.output)
  const max = totals.length === 0 ? 0 : Math.max(...totals)
  const totalInput = Object.values(usage.days).reduce((sum, day) => sum + day.input, 0)
  const totalOutput = Object.values(usage.days).reduce((sum, day) => sum + day.output, 0)
  const totalTools = Object.values(usage.days).reduce(
    (sum, day) => sum + Object.values(day.tools).reduce((inner, count) => inner + count, 0),
    0,
  )

  const firstWeekday = (new Date(year, month - 1, 1).getDay() + 6) % 7
  const count = daysInMonth(year, month)
  const lines: string[] = ['一  二  三  四  五  六  日  ']
  const cells: CalendarCell[] = []

  for (let week = 0; week < 6; week += 1) {
    let row = ''
    for (let col = 0; col < 7; col += 1) {
      const day = week * 7 + col - firstWeekday + 1
      if (day < 1 || day > count) {
        row += '    '
        continue
      }
      const date = dayDate(year, month, day)
      const value = usage.days[date]
      const total = value === undefined ? 0 : value.input + value.output
      const mark = date === selected ? '*' : density(total, max)
      row += `${String(day).padStart(2, '0')}${mark} `
      cells.push({ date, row: week + 1, col })
    }
    lines.push(row)
  }

  lines.push(
    `本月：输入 ${totalInput} tok · 输出 ${totalOutput} tok · 工具 ${totalTools} 次`,
  )
  if (Object.keys(usage.days).length === 0) {
    lines.unshift('这个月还没有用量记录')
  }
  return {
    title: `用量日历 ${monthKey(year, month)}`,
    lines,
    hint: '←→↑↓ 选日 · Enter 明细 · [ ] 换月 · Esc 关闭',
    cells,
  }
}

function pairLine(label: string, pair: TokenPair): string {
  return `${label}：输入 ${pair.input} tok · 输出 ${pair.output} tok`
}

export function buildDetails(usage: MonthUsage, date: string): DetailPanel {
  const day = usage.days[date]
  if (day === undefined) {
    return {
      title: `用量明细 ${date}`,
      lines: ['这一天没有记录'],
      hint: 'Esc 返回日历',
    }
  }

  const lines = [pairLine('合计', { input: day.input, output: day.output })]
  const sessions = Object.entries(day.sessions)
  lines.push(
    sessions.length === 0
      ? '会话：没有记录'
      : `会话 ${sessions.length} 个：${sessions
          .map(([id, pair]) => `${id}（${pair.input}/${pair.output}）`)
          .join('、')}`,
  )
  const models = Object.entries(day.models)
  lines.push(
    models.length === 0
      ? '模型：没有记录'
      : `模型：${models
          .map(([name, pair]) => `${name}（${pair.input}/${pair.output}）`)
          .join('、')}`,
  )
  const tools = Object.entries(day.tools)
  lines.push(
    tools.length === 0
      ? '工具调用：没有记录'
      : `工具调用 ${tools.reduce((sum, [, count]) => sum + count, 0)} 次：${tools
          .map(([name, count]) => `${name} ${count}`)
          .join('、')}`,
  )
  return {
    title: `用量明细 ${date}`,
    lines,
    hint: 'Esc 返回日历',
  }
}
