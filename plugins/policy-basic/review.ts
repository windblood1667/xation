import type { Client } from '../../sdk/src/index.ts'

export interface ReviewVerdict {
  readonly decision: 'allow' | 'deny' | 'ask'
  readonly reason: string
}

export type Reviewer = (tool: string, kind: string, args: unknown) => Promise<ReviewVerdict>

interface Endpoint {
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
}

function parseAnswer(text: string): ReviewVerdict | null {
  const word = text
    .trim()
    .toLowerCase()
    .split(/\s+/)[0]
    ?.replace(/[^a-z]/g, '')
  if (word === 'deny' || word === 'no') return { decision: 'deny', reason: '自动审批器拒绝' }
  if (word === 'allow' || word === 'yes') return { decision: 'allow', reason: '自动审批器放行' }
  if (word === 'ask' || word === 'confirm') return { decision: 'ask', reason: '自动审批器要求确认' }
  return null
}

function prompt(tool: string, kind: string, args: unknown): string {
  return [
    '你是权限审批器。只根据风险和必要性回答 allow、deny 或 ask，不要解释。',
    `工作目录：${process.cwd()}`,
    `工具：${tool}（${kind}）`,
    `参数：${JSON.stringify(args).slice(0, 2000)}`,
  ].join('\n')
}

export function createReviewer(
  settings: Client | undefined,
  model: Client | undefined,
  fetchImpl: typeof fetch = fetch,
): Reviewer {
  return async (tool, kind, args) => {
    const stored = settings === undefined ? {} : ((await settings.call('all', {})) as Record<string, string>)
    const provider = stored['approver.provider'] ?? process.env['XATION_AUTO_PROVIDER'] ?? 'current'

    if (provider === 'allow-all') return { decision: 'allow', reason: '自动审批器未启用模型审查' }
    if (provider === 'ask') return { decision: 'ask', reason: '自动审批器配置为总是询问' }

    const content = prompt(tool, kind, args)

    try {
      if (provider === 'current') {
        if (model === undefined) return { decision: 'ask', reason: '没有可用的当前模型，转人工确认' }
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 8000)
        let text = ''
        try {
          for await (const event of model.stream(
            'stream',
            { messages: [{ role: 'user', content }], tools: [] },
            { signal: controller.signal },
          )) {
            const chunk = event as { readonly type?: string; readonly text?: string }
            if (chunk.type === 'text') text += chunk.text ?? ''
            if (chunk.type === 'done') break
          }
        } finally {
          clearTimeout(timer)
        }
        return parseAnswer(text) ?? { decision: 'ask', reason: '自动审批器回答不明确，转人工确认' }
      }

      const endpoint: Endpoint | null =
        provider === 'deepseek'
          ? {
              baseUrl: 'https://api.deepseek.com/v1',
              apiKey: stored['approver.apiKey'] ?? stored['model.apiKey'] ?? '',
              model: stored['approver.model'] ?? 'deepseek-chat',
            }
          : provider === 'local'
            ? {
                baseUrl: stored['approver.baseUrl'] ?? 'http://127.0.0.1:11434/v1',
                apiKey: stored['approver.apiKey'] ?? '',
                model: stored['approver.model'] ?? 'qwen2.5-coder',
              }
            : provider === 'endpoint'
              ? {
                  baseUrl: stored['approver.baseUrl'] ?? '',
                  apiKey: stored['approver.apiKey'] ?? '',
                  model: stored['approver.model'] ?? '',
                }
              : null

      if (endpoint === null || endpoint.baseUrl.length === 0 || endpoint.model.length === 0) {
        return { decision: 'ask', reason: `自动审批器配置不完整（${provider}），转人工确认` }
      }

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 8000)
      try {
        const response = await fetchImpl(`${endpoint.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(endpoint.apiKey.length > 0 ? { authorization: `Bearer ${endpoint.apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: endpoint.model,
            messages: [{ role: 'user', content }],
            max_tokens: 16,
          }),
          signal: controller.signal,
        })
        if (!response.ok) return { decision: 'ask', reason: `自动审批器请求失败（${response.status}）` }
        const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
        const text = data.choices?.[0]?.message?.content ?? ''
        return parseAnswer(text) ?? { decision: 'ask', reason: '自动审批器回答不明确，转人工确认' }
      } finally {
        clearTimeout(timer)
      }
    } catch {
      return { decision: 'ask', reason: '自动审批器出错，转人工确认' }
    }
  }
}
