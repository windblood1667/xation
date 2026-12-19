export interface UsageEventRecord {
  readonly topic: string
  readonly payload: unknown
}

function parseUsageEvent(value: unknown): UsageEventRecord | null {
  if (value === null || typeof value !== 'object') return null
  const record = value as { topic?: unknown; payload?: unknown }
  const topic = String(record.topic ?? '')
  if (topic !== 'usage' && topic !== 'tool.after') return null
  return { topic, payload: record.payload ?? {} }
}

export async function consumeUsageEvents(
  stream: AsyncIterable<unknown>,
  handle: (record: UsageEventRecord) => void,
  onError: (error: unknown) => void,
): Promise<void> {
  try {
    for await (const value of stream) {
      const record = parseUsageEvent(value)
      if (record === null) continue
      try {
        handle(record)
      } catch (error) {
        onError(error)
      }
    }
  } catch (error) {
    onError(error)
  }
}
