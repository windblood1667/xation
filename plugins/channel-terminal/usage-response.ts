import type {
  UsageCalendarCell,
  UsageCalendarPanel,
  UsageDetailPanel,
  UsageIntensity,
} from './usage-view.ts'

function usageLines(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  return value.every((line): line is string => typeof line === 'string') ? value : null
}

function asUsageIntensity(value: unknown): UsageIntensity | null {
  return value === 0 || value === 1 || value === 2 || value === 3 || value === 4 ? value : null
}

export function asUsageCalendarPanel(value: unknown): UsageCalendarPanel | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const panel = value as Record<string, unknown>
  if (
    typeof panel['title'] !== 'string' ||
    typeof panel['hint'] !== 'string' ||
    typeof panel['summary'] !== 'string' ||
    typeof panel['empty'] !== 'boolean' ||
    !Array.isArray(panel['weekdays']) ||
    !panel['weekdays'].every((day): day is string => typeof day === 'string') ||
    !Array.isArray(panel['cells'])
  ) {
    return null
  }
  const cells: UsageCalendarCell[] = []
  for (const raw of panel['cells']) {
    if (raw === null || typeof raw !== 'object') return null
    const cell = raw as Record<string, unknown>
    const intensity = asUsageIntensity(cell['intensity'])
    if (
      typeof cell['date'] !== 'string' ||
      typeof cell['day'] !== 'number' ||
      typeof cell['row'] !== 'number' ||
      typeof cell['col'] !== 'number' ||
      intensity === null
    ) {
      return null
    }
    cells.push({
      date: cell['date'],
      day: cell['day'],
      row: cell['row'],
      col: cell['col'],
      intensity,
    })
  }
  const warning = panel['warning']
  return {
    title: panel['title'],
    hint: panel['hint'],
    weekdays: panel['weekdays'],
    summary: panel['summary'],
    empty: panel['empty'],
    cells,
    ...(typeof warning === 'string' ? { warning } : {}),
  }
}

export function asUsageDetailPanel(value: unknown): UsageDetailPanel | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const panel = value as Record<string, unknown>
  const lines = usageLines(panel['lines'])
  if (typeof panel['title'] !== 'string' || typeof panel['hint'] !== 'string' || lines === null) {
    return null
  }
  const warning = panel['warning']
  return {
    title: panel['title'],
    lines,
    hint: panel['hint'],
    ...(typeof warning === 'string' ? { warning } : {}),
  }
}
