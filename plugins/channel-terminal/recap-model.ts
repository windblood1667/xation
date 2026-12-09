export interface RecapEndpoint {
  readonly baseUrl: string
  readonly model: string
  readonly apiKey: string
}

export interface RecapRecord {
  readonly role: string
  readonly content: string
  readonly toolName?: string
}

const TIMEOUT_MS = 20_000

export function formatRecapInput(records: readonly RecapRecord[]): string {
  return records
    .map((record) => {
      const name = record.toolName === undefined ? '' : `(${record.toolName})`
      return `${record.role}${name}: ${record.content.slice(0, 2000)}`
    })
    .join('\n')
    .slice(0, 60_000)
}

export async function requestRecap(
  endpoint: RecapEndpoint,
  records: readonly RecapRecord[],
  options: { readonly fetchImpl?: typeof fetch; readonly signal?: AbortSignal } = {},
): Promise<string | null> {
  if (endpoint.baseUrl.length === 0 || endpoint.model.length === 0) {
    throw new Error('回顾模型没有配置地址或模型。下一步：/settings 里选“回顾模型 → endpoint”并填写')
  }

  const fetchImpl = options.fetchImpl ?? fetch
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  if (options.signal?.aborted === true) controller.abort()
  options.signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)

  try {
    const response = await fetchImpl(`${endpoint.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(endpoint.apiKey.length > 0 ? { authorization: `Bearer ${endpoint.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: endpoint.model,
        messages: [
          {
            role: 'system',
            content:
              '用一段话回顾当前会话：用户想做什么、已经完成了什么、还有什么没完成。不要编造，不超过 120 字。',
          },
          { role: 'user', content: formatRecapInput(records) },
        ],
        stream: false,
        max_tokens: 300,
      }),
      signal: controller.signal,
    })

    if (!response.ok) {
      const body = await response.text()
      throw new Error(
        `回顾请求失败（${response.status}）：${body.slice(0, 200)}。下一步：检查 /settings 里的回顾地址、模型和密钥`,
      )
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>
    }
    const content = data.choices?.[0]?.message?.content
    return typeof content === 'string' && content.trim().length > 0 ? content.trim() : null
  } catch (error) {
    if (controller.signal.aborted && options.signal?.aborted !== true) {
      throw new Error('回顾请求超时。下一步：检查本地模型是否在运行，或调大超时')
    }
    throw error
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}
