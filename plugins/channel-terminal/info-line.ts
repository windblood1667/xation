import type { Theme } from '../../tui/src/index.ts'
import { paintMetricText } from '../../tui/src/index.ts'

export function paintInfoLine(line: string, theme: Theme): string {
  if (line.startsWith('✓ ')) return `${theme.green('✓')}${paintMetricText(line.slice(1), theme)}`
  if (line.startsWith('✗ ')) return `${theme.red('✗')}${paintMetricText(line.slice(1), theme)}`
  if (line.startsWith('! ')) return `${theme.yellow('!')}${paintMetricText(line.slice(1), theme)}`
  if (line.length === 0) return line
  if (/^(没有|这个月还没有|这一天没有|（)/.test(line)) {
    return paintMetricText(line, theme, theme.faint)
  }
  const colon = line.indexOf('：')
  if (colon > 0 && colon <= 12) {
    return `${theme.muted(line.slice(0, colon + 1))}${paintMetricText(line.slice(colon + 1), theme)}`
  }
  return paintMetricText(line, theme)
}

export function paintContextInfoLine(
  line: string,
  theme: Theme,
  percent: number | null,
  dangerAt: number,
): string {
  const match = /^(上下文占用：)(<1|\d+(?:\.\d+)?%)(.*)$/.exec(line)
  if (match === null) return paintInfoLine(line, theme)

  const head = `${match[1] ?? ''}${match[2] ?? ''}`
  const danger = percent !== null && percent >= dangerAt
  const paintedHead = danger ? theme.bold(theme.splash(head)) : theme.accent(head)
  const rest = match[3] ?? ''
  return `${paintedHead}${rest.length > 0 ? paintMetricText(rest, theme, theme.faint) : ''}`
}
