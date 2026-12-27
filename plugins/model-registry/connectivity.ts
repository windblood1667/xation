import type { Client } from '../../sdk/src/index.ts'
import { registryCopy } from './copy.ts'
import type { RegistryLanguage } from './copy.ts'

export async function testConnection(
  model: Client,
  timeoutMs = 15_000,
  language: RegistryLanguage = 'en',
): Promise<string> {
  const copy = registryCopy(language)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    let reply = ''
    for await (const event of model.stream(
      'stream',
      { messages: [{ role: 'user', content: copy.probe }], tools: [] },
      { signal: controller.signal },
    )) {
      const chunk = event as { readonly type?: string; readonly text?: string }
      if (chunk.type === 'text') reply += chunk.text ?? ''
      if (chunk.type === 'done') break
    }
    return reply.trim()
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`${copy.timeout(timeoutMs)}。下一步：确认网络、端点与密钥`)
    }
    if (error instanceof Error) throw error
    throw new Error(`${copy.failed}。下一步：确认网络、端点与密钥`)
  } finally {
    clearTimeout(timer)
  }
}
