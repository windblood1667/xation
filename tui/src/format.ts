import type { Theme } from './theme.ts'

const CJK = /[\u3000-\u9fff\uff00-\uffef]/

type TextTone = (text: string) => string

const METRIC_SEPARATOR =
  /(上下文占用[：:]\s*(?:<1|\d+(?:\.\d+)?)%|上下文\s*(?:<1|\d+(?:\.\d+)?)%|上下文\s+[\d,]+|ctx\s+(?:<1|\d+(?:\.\d+)?)%|\d[\d,]*\s+tok(?:en)?\b)/g

export const CONTEXT_LIMIT_PERCENT = 85

export function contextDangerThreshold(compactionPercent: number | null): number {
  if (
    compactionPercent === null ||
    !Number.isFinite(compactionPercent) ||
    compactionPercent <= 0
  ) {
    return CONTEXT_LIMIT_PERCENT
  }
  return Math.min(CONTEXT_LIMIT_PERCENT, compactionPercent)
}

export function contextTone(
  theme: Theme,
  percent: number,
  dangerAt: number = CONTEXT_LIMIT_PERCENT,
): TextTone {
  return percent >= contextDangerThreshold(dangerAt) ? theme.splash : theme.accent
}

const plainTone: TextTone = (text) => text

export function paintMetricText(
  text: string,
  theme: Theme,
  base: TextTone = plainTone,
): string {
  if (text.length === 0) return text
  return text
    .split(METRIC_SEPARATOR)
    .map((part, index) => {
      if (part.length === 0) return ''
      return index % 2 === 1 ? theme.accent(part) : base(part)
    })
    .join('')
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return minutes === 0 ? `${seconds}s` : `${minutes}m ${seconds}s`
}

export function formatTokens(tokens: number): string {
  return String(Math.max(0, Math.round(tokens)))
}

export function turnSummary(elapsedMs: number, tokens: number): string {
  return `Worked for ${formatDuration(elapsedMs)}, took ${formatTokens(tokens)} tok.`
}

export function interruptSummary(elapsedMs: number, tokens: number): string {
  return `Interrupted after ${formatDuration(elapsedMs)}, took ${formatTokens(tokens)} tok.`
}

// 真实用量要等模型提供方在流里回报；在那之前按字符给一个可见的近似值。
export function estimateTokens(text: string): number {
  let tokens = 0

  for (const character of text) {
    tokens += CJK.test(character) ? 1 : 0.25
  }

  return Math.ceil(tokens)
}
