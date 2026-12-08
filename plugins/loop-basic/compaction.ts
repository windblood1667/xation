import type { ChatMessage } from '../../contracts/chat-model/types.ts'

export interface CompactionOptions {
  readonly maxChars: number
  readonly keepMessages: number
}

export interface CompactionResult {
  readonly messages: ChatMessage[]
  readonly dropped: number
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

export function compactMessages(
  messages: readonly ChatMessage[],
  options: CompactionOptions = compactionOptions(),
): CompactionResult {
  const chars = messages.reduce((total, message) => total + message.content.length, 0)
  if (chars <= options.maxChars || messages.length <= options.keepMessages) {
    return { messages: [...messages], dropped: 0 }
  }

  let start = Math.max(0, messages.length - options.keepMessages)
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
