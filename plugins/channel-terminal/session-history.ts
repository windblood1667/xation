import type { SessionRecord } from './contracts/session/types.ts'
import type { TuiLanguage, ViewMessage } from '../../tui/src/index.ts'
import { terminalCopy } from './copy.ts'

export interface HistoryRecord {
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  readonly content: string
  readonly toolCalls?: unknown
  readonly toolCallId?: string
  readonly toolName?: string
  readonly worked?: SessionRecord['worked']
  readonly usage?: SessionRecord['usage']
}

function askQuestions(records: readonly HistoryRecord[]): Map<string, string> {
  const questions = new Map<string, string>()
  for (const record of records) {
    if (record.role !== 'assistant' || !Array.isArray(record.toolCalls)) continue
    for (const raw of record.toolCalls) {
      if (raw === null || typeof raw !== 'object') continue
      const call = raw as { name?: unknown; id?: unknown; args?: unknown }
      if (
        call.name !== 'ask' ||
        typeof call.id !== 'string' ||
        call.args === null ||
        typeof call.args !== 'object'
      ) {
        continue
      }
      const question = (call.args as { question?: unknown }).question
      if (typeof question === 'string' && question.trim().length > 0) {
        questions.set(call.id, question)
      }
    }
  }
  return questions
}

export function buildHistoryMessages(
  records: readonly HistoryRecord[],
  language: TuiLanguage,
  formatWorked: (worked: NonNullable<SessionRecord['worked']>) => string,
): ViewMessage[] {
  const copy = terminalCopy(language)
  const questions = askQuestions(records)
  const messages: ViewMessage[] = []
  let turnTokens = 0

  records.forEach((record, index) => {
    if (record.role === 'user') turnTokens = 0
    if (record.usage) turnTokens += record.usage.inputTokens + record.usage.outputTokens
    if (record.role === 'assistant') {
      if (record.content.trim().length > 0) {
        messages.push({
          id: `history-${index}`,
          kind: 'assistant',
          text: record.content,
          done: true,
        })
      }
      if (record.worked !== undefined) {
        messages.push({
          id: `worked-${index}`,
          kind: 'worked',
          text: formatWorked({ ...record.worked, tokens: turnTokens || record.worked.tokens }),
          done: true,
        })
        turnTokens = 0
      }
      return
    }

    if (record.role === 'tool') {
      const question =
        record.toolName === 'ask' && record.toolCallId !== undefined
          ? questions.get(record.toolCallId)
          : undefined
      messages.push({
        id: `history-${index}`,
        kind: 'tool',
        title: record.toolName ?? copy.common.tool,
        text:
          question === undefined
            ? record.content
            : copy.ask.record(question, record.content),
        done: true,
      })
      return
    }

    messages.push({
      id: `history-${index}`,
      kind: record.role,
      text: record.content,
      done: true,
    })
  })

  return messages
}
