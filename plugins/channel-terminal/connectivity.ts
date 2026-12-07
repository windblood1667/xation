import type { Client } from '../../sdk/src/index.ts'

export async function testConnection(model: Client, timeoutMs = 15_000): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    let reply = ''

    for await (const event of model.stream(
      'stream',
      { messages: [{ role: 'user', content: '只回复 ok 两个字符' }], tools: [] },
      { signal: controller.signal },
    )) {
      const chunk = event as { readonly type?: string; readonly text?: string }
      if (chunk.type === 'text') reply += chunk.text ?? ''
      if (chunk.type === 'done') break
    }

    return reply.trim()
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`连接超时（${timeoutMs} 毫秒）。下一步：检查网络、地址或密钥后重试`)
    }

    if (error instanceof Error) throw error
    throw new Error(`连接失败。下一步：检查网络、地址或密钥后重试`)
  } finally {
    clearTimeout(timer)
  }
}
