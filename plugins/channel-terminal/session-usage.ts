import { estimateTokens } from '../../tui/src/index.ts'
import type { SessionUsage } from '../../contracts/session/types.ts'

export interface SessionUsageRecord {
  readonly content: string
  readonly usage?: SessionUsage
}

export interface SessionUsageSnapshot {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly contextWindow: number
  readonly sessionTokens: number
}

function normalizedWindow(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

export function sessionUsageFromRecords(
  records: readonly SessionUsageRecord[],
  fallbackContextWindow: number,
): SessionUsageSnapshot {
  let found = false
  let inputTokens = 0
  let outputTokens = 0
  let contextWindow = 0
  let sessionTokens = 0

  for (const record of records) {
    if (record.usage === undefined) continue
    found = true
    inputTokens = record.usage.inputTokens
    outputTokens = record.usage.outputTokens
    contextWindow = record.usage.contextWindow
    sessionTokens += record.usage.inputTokens + record.usage.outputTokens
  }

  if (found) {
    return {
      inputTokens,
      outputTokens,
      contextWindow:
        normalizedWindow(contextWindow) || normalizedWindow(fallbackContextWindow),
      sessionTokens,
    }
  }

  const tokens = estimateTokens(records.map((record) => record.content).join(''))
  return {
    inputTokens: tokens,
    outputTokens: 0,
    contextWindow: normalizedWindow(fallbackContextWindow),
    sessionTokens: tokens,
  }
}
