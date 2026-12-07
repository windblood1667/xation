const CJK = /[\u3000-\u9fff\uff00-\uffef]/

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

// 真实用量要等模型提供方在流里回报；在那之前按字符给一个可见的近似值。
export function estimateTokens(text: string): number {
  let tokens = 0

  for (const character of text) {
    tokens += CJK.test(character) ? 1 : 0.25
  }

  return Math.ceil(tokens)
}
