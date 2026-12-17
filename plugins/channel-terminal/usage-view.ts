import type { Theme } from '../../tui/src/index.ts'
import { padToWidth, paintMetricText } from '../../tui/src/index.ts'
import type { TuiLanguage } from '../../tui/src/index.ts'
import { terminalCopy } from './copy.ts'

export type UsageIntensity = 0 | 1 | 2 | 3 | 4

export interface UsageCalendarCell {
  readonly date: string
  readonly day: number
  readonly row: number
  readonly col: number
  readonly intensity: UsageIntensity
}

export interface UsageCalendarPanel {
  readonly title: string
  readonly hint: string
  readonly weekdays: readonly string[]
  readonly summary: string
  readonly empty: boolean
  readonly cells: readonly UsageCalendarCell[]
  readonly warning?: string
}

export interface UsageDetailPanel {
  readonly title: string
  readonly lines: readonly string[]
  readonly hint: string
  readonly warning?: string
}

export function renderUsageCalendar(
  panel: UsageCalendarPanel,
  theme: Theme,
  selected: string,
  today: string,
  language: TuiLanguage = 'en',
  hovered = '',
): string[] {
  const copy = terminalCopy(language)
  const cells = new Map(panel.cells.map((cell) => [`${cell.row}:${cell.col}`, cell]))
  const lines: string[] = [panel.weekdays.map((label) => padToWidth(` ${label} `, 4)).join('')]

  for (let row = 1; row <= 6; row += 1) {
    let line = ''
    for (let col = 0; col < 7; col += 1) {
      const cell = cells.get(`${row}:${col}`)
      if (cell === undefined) {
        line += '    '
        continue
      }
      const day = ` ${String(cell.day).padStart(2, ' ')}`
      const foreground =
        cell.date === today
          ? theme.highlight(day)
          : cell.intensity === 0
            ? theme.faint(day)
            : day
      const selectedText = cell.date === today ? theme.highlight(day) : day
      line +=
        cell.date === selected
          ? `${theme.selection(theme.bold(selectedText))} `
          : cell.date === hovered
            ? `${theme.hover(theme.bold(theme.accent(day)))} `
          : `${theme.cell(cell.intensity, foreground)} `
    }
    lines.push(line)
  }

  lines.push(paintMetricText(panel.summary, theme, theme.muted))
  if (panel.empty) lines.push(theme.faint(copy.usage.noUsage))
  lines.push(theme.faint(copy.usage.legend))
  if (panel.warning !== undefined) lines.push(theme.yellow(panel.warning))
  lines.push(panel.hint)
  return lines
}
