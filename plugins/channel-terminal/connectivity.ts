import type { Client } from '../../sdk/src/index.ts'
import type { TuiLanguage } from '../../tui/src/index.ts'
import { terminalCopy } from './copy.ts'
import { UserFacingError } from './message.ts'

export async function testConnection(
  model: Client,
  timeoutMs = 15_000,
  language: TuiLanguage = 'en',
): Promise<string> {
  const copy = terminalCopy(language)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    let reply = ''

    for await (const event of model.stream(
      'stream',
      { messages: [{ role: 'user', content: copy.connectivity.probe }], tools: [] },
      { signal: controller.signal },
    )) {
      const chunk = event as { readonly type?: string; readonly text?: string }
      if (chunk.type === 'text') reply += chunk.text ?? ''
      if (chunk.type === 'done') break
    }

    return reply.trim()
  } catch (error) {
    if (controller.signal.aborted) {
      throw new UserFacingError(copy.connectivity.timeout(timeoutMs))
    }

    if (error instanceof Error) throw error
    throw new UserFacingError(copy.connectivity.failed)
  } finally {
    clearTimeout(timer)
  }
}
