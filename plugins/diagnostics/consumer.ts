import type { Event } from '../events/bus.ts'
import type { Recorder } from './recorder.ts'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function consumeEvents(
  stream: AsyncIterable<unknown>,
  recorder: Recorder,
): Promise<void> {
  try {
    for await (const event of stream) recorder.record(event as Event)
  } catch (error) {
    // 订阅中断不能拖垮诊断进程，错误本身也记入最近事件
    recorder.record({
      topic: 'diagnostics.error',
      payload: { message: messageOf(error) },
      at: Date.now(),
    })
  }
}
