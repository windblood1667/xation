import type { ChatMessage } from './contracts/chat-model/types.ts'

export interface CompactionOptions {
  readonly keepMessages: number
}

export interface CompactionResult {
  readonly messages: ChatMessage[]
  readonly dropped: number
}

export interface AutocompactInput {
  readonly mode?: string
  readonly percent?: string
  readonly tokens?: string
}

export interface AutocompactConfig {
  readonly mode: 'off' | 'percent' | 'tokens'
  readonly percent: number
  readonly tokens: number
  readonly keepMessages: number
}

export interface AutocompactMetric {
  readonly tokens: number
  readonly source: 'usage' | 'estimate'
  readonly contextWindow: number
}

const CJK = /[\u3000-\u9fff\uff00-\uffef]/

function envNumber(name: string, fallback: number): number {
  const parsed = Number(process.env[name] ?? '')
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback
}

export function compactionOptions(): CompactionOptions {
  return {
    keepMessages: envNumber('XATION_COMPACT_KEEP', 12),
  }
}

export function autocompactFrom(input: AutocompactInput | undefined): AutocompactConfig {
  const mode = input?.mode
  const percent = Number(input?.percent ?? '')
  const tokens = Number(input?.tokens ?? '')

  return {
    mode: mode === 'off' || mode === 'tokens' ? mode : 'percent',
    percent:
      Number.isFinite(percent) && percent > 0 && percent < 100 ? Math.floor(percent) : 80,
    tokens: Number.isFinite(tokens) && tokens > 0 ? Math.floor(tokens) : 100_000,
    keepMessages: envNumber('XATION_COMPACT_KEEP', 12),
  }
}

export function estimateMessageTokens(messages: readonly ChatMessage[]): number {
  let tokens = 0
  for (const message of messages) {
    for (const character of message.content) {
      tokens += CJK.test(character) ? 1 : 0.25
    }
    tokens += (message.images?.length ?? 0) * 1600
  }
  return Math.ceil(tokens)
}

export function shouldAutocompact(
  metric: AutocompactMetric,
  config: AutocompactConfig,
): boolean {
  if (config.mode === 'off' || metric.tokens <= 0) return false
  if (config.mode === 'tokens') return metric.tokens >= config.tokens
  return (
    metric.contextWindow > 0 &&
    metric.tokens * 100 >= metric.contextWindow * config.percent
  )
}

export interface CompactionPlan {
  readonly kept: ChatMessage[]
  readonly dropped: ChatMessage[]
}

export function splitForCompaction(
  messages: readonly ChatMessage[],
  keepMessages: number,
): CompactionPlan {
  if (messages.length <= keepMessages) {
    return { kept: [...messages], dropped: [] }
  }

  let start = Math.max(0, messages.length - keepMessages)
  while (start > 0 && messages[start]?.role !== 'user') start -= 1

  if (messages[start]?.role !== 'user' || start === 0) {
    return { kept: [...messages], dropped: [] }
  }

  return {
    kept: messages.slice(start),
    dropped: messages.slice(0, start),
  }
}

export function compactToKeep(
  messages: readonly ChatMessage[],
  keepMessages: number,
): CompactionResult {
  const plan = splitForCompaction(messages, keepMessages)
  if (plan.dropped.length === 0) {
    return { messages: [...messages], dropped: 0 }
  }

  return {
    messages: [
      {
        role: 'system',
        content: `[已压缩] 较早的 ${plan.dropped.length} 条消息因上下文过长被省略。`,
      },
      ...plan.kept,
    ],
    dropped: plan.dropped.length,
  }
}
