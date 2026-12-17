import type { TuiLanguage } from '../../tui/src/index.ts'
import { terminalCopy } from './copy.ts'

export type AutocompactMode = 'percent' | 'tokens' | 'off'

export interface AutocompactSettings {
  readonly mode?: string | undefined
  readonly percent?: string | undefined
  readonly tokens?: string | undefined
}

export function compactionLinePercent(
  settings: AutocompactSettings | null,
  contextWindow: number,
): number | null {
  if (settings !== null && settings.mode === 'off') return null
  if (settings !== null && settings.mode === 'tokens') {
    const rawTokens = Number(settings.tokens ?? '')
    const tokens =
      Number.isFinite(rawTokens) && rawTokens > 0 ? Math.floor(rawTokens) : 100_000
    return contextWindow > 0 ? (tokens / contextWindow) * 100 : null
  }
  const rawPercent = Number(settings?.percent ?? '')
  return Number.isFinite(rawPercent) && rawPercent > 0 && rawPercent < 100
    ? Math.floor(rawPercent)
    : 80
}

export interface ContextReportInput {
  readonly pct: number | null
  readonly window: number
  readonly sessionInput: number
  readonly sessionOutput: number
  readonly estimates: Readonly<Record<string, number>>
  readonly autocompact: {
    readonly mode: AutocompactMode
    readonly percent: number
    readonly tokens: number
  }
}

export interface ContextReport {
  readonly occupancy: readonly string[]
  readonly details: readonly string[]
}

export function buildContextReport(
  input: ContextReportInput,
  language: TuiLanguage = 'en',
): ContextReport {
  const copy = terminalCopy(language)
  const estimate = (key: string): number => input.estimates[key] ?? 0
  const total =
    estimate('user') +
    estimate('assistant') +
    estimate('thinking') +
    estimate('tool') +
    estimate('system')
  const used =
    input.pct !== null && input.window > 0
      ? Math.round((input.window * input.pct) / 100)
      : null
  const remaining = used === null ? null : Math.max(0, input.window - used)

  const occupancy: string[] = []
  if (input.pct !== null && input.window > 0) {
    occupancy.push(copy.contextReport.occupancy(input.pct, input.window))
    occupancy.push(copy.contextReport.usedRemaining(used ?? 0, remaining ?? 0))
  } else if (input.window > 0) {
    occupancy.push(copy.contextReport.occupancyUnknownReal)
    occupancy.push(copy.contextReport.windowUsedUnknown(input.window))
  } else {
    occupancy.push(copy.contextReport.occupancyUnknownWindow)
  }

  if (input.autocompact.mode === 'off') {
    occupancy.push(copy.contextReport.autoOff)
  } else if (input.autocompact.mode === 'tokens') {
    occupancy.push(copy.contextReport.autoTokens(input.autocompact.tokens))
  } else if (input.window > 0) {
    occupancy.push(
      copy.contextReport.autoPercent(
        input.autocompact.percent,
        Math.floor((input.window * input.autocompact.percent) / 100),
      ),
    )
  } else {
    occupancy.push(copy.contextReport.autoPercentNoWindow(input.autocompact.percent))
  }

  const details: string[] = []
  details.push(
    input.pct === null
      ? copy.contextReport.estimateMissing(total)
      : copy.contextReport.estimate(total),
  )
  details.push(
    copy.contextReport.breakdownA(
      estimate('user'),
      estimate('assistant'),
      estimate('thinking'),
    ),
  )
  details.push(copy.contextReport.breakdownB(estimate('tool'), estimate('system')))
  details.push(
    copy.contextReport.sessionTotal(input.sessionInput, input.sessionOutput),
  )

  return { occupancy, details }
}
