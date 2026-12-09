import type { ChatMessage } from '../../contracts/chat-model/types.ts'

export interface CompactionOptions {
  readonly maxChars: number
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

function envNumber(name: string, fallback: number): number {
  const parsed = Number(process.env[name] ?? '')
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback
}

export function compactionOptions(): CompactionOptions {
  return {
    maxChars: envNumber('XATION_COMPACT_CHARS', 120_000),
    keepMessages: envNumber('XATION_COMPACT_KEEP', 12),
  }
}

export function autocompactFrom(input: AutocompactInput | undefined): AutocompactConfig | null {
  if (input === undefined) return null

  const mode = input.mode
  if (mode !== 'off' && mode !== 'percent' && mode !== 'tokens') return null

  const percent = Number(input.percent ?? '')
  const tokens = Number(input.tokens ?? '')

  return {
    mode,
    percent: Number.isFinite(percent) && percent > 0 && percent < 100 ? Math.floor(percent) : 80,
    tokens: Number.isFinite(tokens) && tokens > 0 ? Math.floor(tokens) : 100_000,
    keepMessages: envNumber('XATION_COMPACT_KEEP', 12),
  }
}

export function shouldAutocompact(
  inputTokens: number,
  contextWindow: number,
  config: AutocompactConfig,
): boolean {
  if (config.mode === 'off' || inputTokens <= 0) return false
  if (config.mode === 'tokens') return inputTokens >= config.tokens
  return contextWindow > 0 && inputTokens * 100 >= contextWindow * config.percent
}

export function compactToKeep(
  messages: readonly ChatMessage[],
  keepMessages: number,
): CompactionResult {
  if (messages.length <= keepMessages) {
    return { messages: [...messages], dropped: 0 }
  }

  let start = Math.max(0, messages.length - keepMessages)
  while (start > 0 && messages[start]?.role !== 'user') start -= 1

  if (messages[start]?.role !== 'user' || start === 0) {
    return { messages: [...messages], dropped: 0 }
  }

  return {
    messages: [
      {
        role: 'system',
        content: `[已压缩] 较早的 ${start} 条消息因上下文过长被省略。`,
      },
      ...messages.slice(start),
    ],
    dropped: start,
  }
}

export function compactMessages(
  messages: readonly ChatMessage[],
  options: CompactionOptions = compactionOptions(),
): CompactionResult {
  const chars = messages.reduce((total, message) => total + message.content.length, 0)
  if (chars <= options.maxChars) {
    return { messages: [...messages], dropped: 0 }
  }

  return compactToKeep(messages, options.keepMessages)
}
