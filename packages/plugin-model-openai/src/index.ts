import type { Plugin } from '@plugagent/kernel'

import { parseSseEvents } from './sse.ts'
import type { ChatModel, ModelChunk, ModelRequest } from './types.ts'

export type { ChatMessage, ChatModel, ModelChunk, ModelRequest } from './types.ts'

export interface ModelOptions {
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

export class ModelError extends Error {
  readonly code: string

  constructor(code: string, text: string, options?: ErrorOptions) {
    super(text, options)
    this.name = new.target.name
    this.code = code
  }
}

export class ModelNotConfiguredError extends ModelError {
  constructor(missing: readonly string[]) {
    super(
      'MODEL_NOT_CONFIGURED',
      `未配置模型：缺少 ${missing.join('、')}。下一步：设置这些环境变量后重试。`,
    )
  }
}

export class ModelRequestError extends ModelError {
  constructor(text: string, options?: ErrorOptions) {
    super('MODEL_REQUEST_FAILED', text, options)
  }
}

export interface OpenAIModelPlugin extends Plugin, ChatModel {}

interface InterpretedEvent {
  readonly finished: boolean
  readonly text: string | undefined
  readonly truncated: boolean
}

function missingFields(options: ModelOptions): string[] {
  const missing: string[] = []
  if (options.baseUrl.length === 0) missing.push('PLUGAGENT_BASE_URL')
  if (options.apiKey.length === 0) missing.push('PLUGAGENT_API_KEY')
  if (options.model.length === 0) missing.push('PLUGAGENT_MODEL')
  return missing
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function extractError(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } }
    const detail = parsed.error?.message
    if (typeof detail === 'string' && detail.length > 0) return detail
  } catch {
    // 响应体不是 JSON；用原文兜底
  }
  return body.slice(0, 200) || '没有响应内容'
}

function describe(error: unknown): string {
  return error instanceof Error ? String(error) : '未知原因'
}

function interpretEvent(event: string): InterpretedEvent {
  if (event === '[DONE]') {
    return { finished: true, text: undefined, truncated: false }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(event)
  } catch {
    throw new ModelRequestError(
      '流式数据无法解析。下一步：确认端点兼容 OpenAI 流式格式，或反馈给提供方。',
    )
  }

  if (!isRecord(parsed)) {
    return { finished: false, text: undefined, truncated: false }
  }

  if ('error' in parsed) {
    const detail = isRecord(parsed['error']) ? parsed['error']['message'] : parsed['error']
    throw new ModelRequestError(
      `服务端在流中报错：${typeof detail === 'string' ? detail : '未说明原因'}。下一步：检查配额或上下文长度后重试。`,
    )
  }

  const choices = parsed['choices']
  if (!Array.isArray(choices) || choices.length === 0) {
    return { finished: false, text: undefined, truncated: false }
  }

  const choice = choices[0]
  if (!isRecord(choice)) {
    return { finished: false, text: undefined, truncated: false }
  }

  const delta = choice['delta']
  const content = isRecord(delta) ? delta['content'] : undefined

  return {
    finished: false,
    text: typeof content === 'string' ? content : undefined,
    truncated: choice['finish_reason'] === 'length',
  }
}

export function createOpenAIModel(options: ModelOptions): OpenAIModelPlugin {
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 60_000
  const url = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`

  async function* stream(
    request: ModelRequest,
    streamOptions: { signal: AbortSignal },
  ): AsyncIterable<ModelChunk> {
    const missing = missingFields(options)
    if (missing.length > 0) throw new ModelNotConfiguredError(missing)

    const controller = new AbortController()
    const forwardAbort = (): void => controller.abort()
    if (streamOptions.signal.aborted) controller.abort()
    streamOptions.signal.addEventListener('abort', forwardAbort, { once: true })

    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${options.apiKey}`,
        },
        body: JSON.stringify({
          model: options.model,
          messages: request.messages,
          stream: true,
        }),
        signal: controller.signal,
      })

      if (!response.ok) {
        const body = await response.text()
        throw new ModelRequestError(
          `请求失败（${response.status}）：${extractError(body)}。下一步：检查密钥、地址与模型名后重试。`,
        )
      }

      if (response.body === null) {
        throw new ModelRequestError('响应没有内容。下一步：确认服务端支持流式输出后重试。')
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      const texts: string[] = []
      let buffer = ''
      let finished = false
      let truncated = false

      const consume = (events: readonly string[]): void => {
        for (const event of events) {
          const interpreted = interpretEvent(event)
          if (interpreted.finished) {
            finished = true
            return
          }
          if (interpreted.text !== undefined) texts.push(interpreted.text)
          if (interpreted.truncated) truncated = true
        }
      }

      while (!finished) {
        if (streamOptions.signal.aborted) break

        const { done, value } = await reader.read()
        if (done) break
        if (value === undefined) continue

        buffer += decoder.decode(value, { stream: true })
        const parsed = parseSseEvents(buffer)
        buffer = parsed.rest
        consume(parsed.events)

        for (const text of texts.splice(0)) {
          yield { type: 'text', text }
        }
      }

      if (!finished && !streamOptions.signal.aborted) {
        buffer += decoder.decode()
        const tail = parseSseEvents(`${buffer}\n\n`)
        consume(tail.events)

        if (tail.rest.trim().length > 0) {
          for (const text of texts.splice(0)) {
            yield { type: 'text', text }
          }
          throw new ModelRequestError(
            '流在半个事件处断开，回答可能不完整。下一步：重试一次，或换一个兼容端点。',
          )
        }
      }

      for (const text of texts.splice(0)) {
        yield { type: 'text', text }
      }

      if (finished) {
        await reader.cancel().catch(() => undefined)
      }

      yield {
        type: 'done',
        reason: streamOptions.signal.aborted ? 'aborted' : truncated ? 'length' : 'stop',
      }
    } catch (error) {
      if (streamOptions.signal.aborted) {
        yield { type: 'done', reason: 'aborted' }
        return
      }

      if (controller.signal.aborted) {
        throw new ModelRequestError(
          `请求超时（${timeoutMs} 毫秒）。下一步：网络恢复后重试，或调大超时。`,
          { cause: error },
        )
      }

      if (error instanceof ModelError) throw error

      throw new ModelRequestError(`请求失败：${describe(error)}。下一步：检查网络与地址后重试。`, {
        cause: error,
      })
    } finally {
      clearTimeout(timer)
      streamOptions.signal.removeEventListener('abort', forwardAbort)
    }
  }

  return {
    manifest: {
      name: 'model-openai',
      version: '0.0.1',
      provides: { 'chat-model': '1.0.0' },
    },
    activate(ctx) {
      ctx.provide('chat-model', { stream } satisfies ChatModel)
    },
    stream,
  }
}
