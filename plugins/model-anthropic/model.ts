import { parseSseEvents } from '../../sdk/src/sse.ts'
import type {
  ChatModel,
  EffortLevel,
  ModelChunk,
  ModelRequest,
  ToolCall,
} from './contracts/chat-model/types.ts'
import { effortsForModel } from './metadata.ts'

export interface AnthropicOptions {
  readonly baseUrl?: string
  readonly apiKey: string
  readonly model: string
  readonly maxTokens?: number
  readonly contextWindow?: number
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
  readonly maxRetries?: number
  readonly baseRetryMs?: number
  readonly sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>
}

const DEFAULT_MAX_TOKENS = 16_384
const DEFAULT_MAX_RETRIES = 2
const DEFAULT_BASE_RETRY_MS = 500
const MAX_RETRY_DELAY_MS = 10_000
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504, 529])

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('已取消', 'AbortError'))
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new DOMException('已取消', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function retryDelayMs(response: Response | undefined, attempt: number, baseRetryMs: number): number {
  const retryAfter = response?.headers.get('retry-after')
  if (retryAfter !== null && retryAfter !== undefined) {
    const seconds = Number(retryAfter.trim())
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(MAX_RETRY_DELAY_MS, Math.ceil(seconds * 1000))
    }
  }
  return Math.min(MAX_RETRY_DELAY_MS, baseRetryMs * 2 ** attempt)
}

const EFFORT_BUDGET: Record<Exclude<EffortLevel, 'auto'>, number> = {
  low: 1024,
  medium: 2048,
  high: 3072,
  xhigh: 4096,
  max: 8192,
}

function thinkingBudget(effort: EffortLevel | undefined): number | undefined {
  if (effort === undefined || effort === 'auto') return undefined
  return EFFORT_BUDGET[effort]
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

interface AnthropicMessage {
  readonly role: 'user' | 'assistant'
  readonly content: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function toAnthropicMessages(messages: ModelRequest['messages']): {
  system: string
  messages: AnthropicMessage[]
} {
  const system = messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n')

  const converted: AnthropicMessage[] = []

  for (const message of messages) {
    if (message.role === 'system') continue

    if (message.role === 'tool') {
      const block = {
        type: 'tool_result',
        tool_use_id: message.toolCallId ?? '',
        content: message.content,
      }
      const previous = converted.at(-1)
      if (
        previous !== undefined &&
        previous.role === 'user' &&
        Array.isArray(previous.content) &&
        previous.content.every((entry) => isRecord(entry) && entry['type'] === 'tool_result')
      ) {
        converted[converted.length - 1] = {
          role: 'user',
          content: [...previous.content, block],
        }
      } else {
        converted.push({ role: 'user', content: [block] })
      }
      continue
    }

    if (message.role === 'assistant') {
      const blocks: unknown[] = []
      if (message.content.length > 0) blocks.push({ type: 'text', text: message.content })
      for (const call of message.toolCalls ?? []) {
        blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: call.args ?? {} })
      }
      converted.push({ role: 'assistant', content: blocks.length > 0 ? blocks : [{ type: 'text', text: '' }] })
      continue
    }

    if ((message.images?.length ?? 0) > 0) {
      const blocks: unknown[] = []
      for (const image of message.images ?? []) {
        blocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: image.mimeType,
            data: image.data,
          },
        })
      }
      if (message.content.length > 0) {
        blocks.push({ type: 'text', text: message.content })
      }
      converted.push({ role: 'user', content: blocks })
      continue
    }

    converted.push({ role: 'user', content: message.content })
  }

  return { system, messages: converted }
}

function applyCacheControl(
  system: string,
  tools: readonly Record<string, unknown>[] | undefined,
  messages: readonly AnthropicMessage[],
  enabled: boolean,
): {
  readonly system: unknown
  readonly tools: readonly Record<string, unknown>[] | undefined
  readonly messages: readonly AnthropicMessage[]
} {
  if (!enabled) {
    return {
      system: system.length > 0 ? system : undefined,
      tools,
      messages,
    }
  }

  const cachedSystem =
    system.length > 0
      ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
      : undefined
  const cachedTools =
    tools !== undefined && tools.length > 0
      ? tools.map((tool, index) =>
          index === tools.length - 1
            ? { ...tool, cache_control: { type: 'ephemeral' } }
            : tool,
        )
      : tools
  const cachedMessages = [...messages]
  const last = cachedMessages.at(-1)
  if (last !== undefined) {
    if (typeof last.content === 'string' && last.content.length > 0) {
      cachedMessages[cachedMessages.length - 1] = {
        role: last.role,
        content: [{ type: 'text', text: last.content, cache_control: { type: 'ephemeral' } }],
      }
    } else if (Array.isArray(last.content) && last.content.length > 0) {
      const blocks = [...last.content]
      const tail = blocks.at(-1)
      if (isRecord(tail)) {
        blocks[blocks.length - 1] = { ...tail, cache_control: { type: 'ephemeral' } }
        cachedMessages[cachedMessages.length - 1] = {
          role: last.role,
          content: blocks,
        }
      }
    }
  }

  return { system: cachedSystem, tools: cachedTools, messages: cachedMessages }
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

export function createModel(options: AnthropicOptions): ChatModel {
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 60_000
  const maxRetries = Math.max(0, Math.floor(options.maxRetries ?? DEFAULT_MAX_RETRIES))
  const baseRetryMs = Math.max(0, Math.floor(options.baseRetryMs ?? DEFAULT_BASE_RETRY_MS))
  const sleepImpl = options.sleepImpl ?? abortableSleep
  const baseUrl = (options.baseUrl ?? 'https://api.anthropic.com/v1').replace(/\/+$/, '')
  const url = `${baseUrl}/messages`
  let useCacheControl = true

  async function* stream(
    request: ModelRequest,
    streamOptions: { signal: AbortSignal },
  ): AsyncIterable<ModelChunk> {
    if (options.apiKey.length === 0) throw new ModelNotConfiguredError(['XATION_API_KEY'])

    const { system, messages } = toAnthropicMessages(request.messages)
    const rawTools =
      request.tools === undefined || request.tools.length === 0
        ? undefined
        : request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: tool.parameters,
          }))
    const budget = thinkingBudget(request.effort)
    let emitted = false
    let attempt = 0

    for (;;) {
      if (streamOptions.signal.aborted) {
        yield { type: 'done', reason: 'aborted' }
        return
      }

      const controller = new AbortController()
      const forwardAbort = (): void => controller.abort()
      streamOptions.signal.addEventListener('abort', forwardAbort, { once: true })
      let timer: ReturnType<typeof setTimeout> | undefined
      const clearIdleTimer = (): void => {
        if (timer !== undefined) {
          clearTimeout(timer)
          timer = undefined
        }
      }
      const resetIdleTimer = (): void => {
        clearIdleTimer()
        timer = setTimeout(() => controller.abort(), timeoutMs)
      }
      let retryDelay: number | null = null
      let retryWithoutCache = false

      try {
        resetIdleTimer()
        const payload = applyCacheControl(system, rawTools, messages, useCacheControl)
        const response = await fetchImpl(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': options.apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: request.model ?? options.model,
            max_tokens: Math.max(options.maxTokens ?? DEFAULT_MAX_TOKENS, (budget ?? 0) + 1024),
            stream: true,
            messages: payload.messages,
            ...(payload.system === undefined ? {} : { system: payload.system }),
            ...(payload.tools === undefined ? {} : { tools: payload.tools }),
            ...(budget === undefined
              ? {}
              : { thinking: { type: 'enabled', budget_tokens: budget } }),
          }),
          signal: controller.signal,
        })
        resetIdleTimer()

        if (!response.ok) {
          const body = await response.text()
          if (response.status === 400 && useCacheControl && /cache_control/i.test(body)) {
            useCacheControl = false
            retryWithoutCache = true
          } else if (
            RETRYABLE_STATUSES.has(response.status) &&
            attempt < maxRetries &&
            !emitted &&
            !streamOptions.signal.aborted
          ) {
            retryDelay = retryDelayMs(response, attempt, baseRetryMs)
          } else {
            throw new ModelRequestError(
              `请求失败（${response.status}）：${extractError(body)}。下一步：检查密钥、地址与模型名后重试。`,
            )
          }
        } else {

      if (response.body === null) {
        throw new ModelRequestError('响应没有内容。下一步：确认服务端支持流式输出后重试。')
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      const blocks = new Map<number, { id: string; name: string; args: string }>()
      const pendingText: string[] = []
      const pendingThinking: string[] = []
      let buffer = ''
      let finished = false
      let stopReason = ''
      let inputTokens = 0
      let cacheReadTokens = 0
      let cacheWriteTokens = 0
      let outputTokens = 0

      const consume = (events: readonly string[]): void => {
        for (const event of events) {
          let payload: unknown
          try {
            payload = JSON.parse(event)
          } catch {
            throw new ModelRequestError('流式数据无法解析。下一步：确认端点兼容 Anthropic 流式格式')
          }
          if (!isRecord(payload)) continue

          switch (payload['type']) {
            case 'message_start': {
              const message = payload['message']
              const usage = isRecord(message) ? message['usage'] : undefined
              if (isRecord(usage)) {
                const input = usage['input_tokens']
                const cacheRead = usage['cache_read_input_tokens']
                const cacheCreate = usage['cache_creation_input_tokens']
                cacheReadTokens = typeof cacheRead === 'number' ? cacheRead : 0
                cacheWriteTokens = typeof cacheCreate === 'number' ? cacheCreate : 0
                inputTokens =
                  (typeof input === 'number' ? input : 0) +
                  cacheReadTokens +
                  cacheWriteTokens
              }
              break
            }
            case 'content_block_start': {
              const block = payload['content_block']
              if (isRecord(block) && block['type'] === 'tool_use') {
                const index = typeof payload['index'] === 'number' ? payload['index'] : 0
                blocks.set(index, {
                  id: String(block['id'] ?? ''),
                  name: String(block['name'] ?? ''),
                  args: '',
                })
              }
              break
            }
            case 'content_block_delta': {
              const delta = payload['delta']
              if (!isRecord(delta)) break
              const index = typeof payload['index'] === 'number' ? payload['index'] : 0

              if (delta['type'] === 'text_delta' && typeof delta['text'] === 'string') {
                pendingText.push(delta['text'])
              } else if (delta['type'] === 'thinking_delta' && typeof delta['thinking'] === 'string') {
                pendingThinking.push(delta['thinking'])
              } else if (delta['type'] === 'input_json_delta' && typeof delta['partial_json'] === 'string') {
                const block = blocks.get(index)
                if (block !== undefined) block.args += delta['partial_json']
              }
              break
            }
            case 'message_delta': {
              const delta = payload['delta']
              if (isRecord(delta) && typeof delta['stop_reason'] === 'string') {
                stopReason = delta['stop_reason']
              }
              const usage = payload['usage']
              if (isRecord(usage) && typeof usage['output_tokens'] === 'number') {
                outputTokens = usage['output_tokens']
              }
              break
            }
            case 'message_stop':
              finished = true
              break
            case 'error': {
              const error = payload['error']
              const detail = isRecord(error) ? error['message'] : error
              throw new ModelRequestError(
                `服务端在流中报错：${typeof detail === 'string' ? detail : '未说明原因'}。下一步：检查配额后重试。`,
              )
            }
          }
        }
      }

      while (!finished) {
        if (streamOptions.signal.aborted) break

        const { done, value } = await reader.read()
        resetIdleTimer()
        if (done) break
        if (value === undefined) continue

        buffer += decoder.decode(value, { stream: true })
        const parsed = parseSseEvents(buffer)
        buffer = parsed.rest
        consume(parsed.events)

        for (const text of pendingThinking.splice(0)) {
          if (text.length > 0) {
            emitted = true
            yield { type: 'thinking', text }
          }
        }
        for (const text of pendingText.splice(0)) {
          emitted = true
          yield { type: 'text', text }
        }
      }

      for (const text of pendingThinking.splice(0)) {
        if (text.length > 0) {
          emitted = true
          yield { type: 'thinking', text }
        }
      }
      for (const text of pendingText.splice(0)) {
        emitted = true
        yield { type: 'text', text }
      }

      if (!finished && !streamOptions.signal.aborted) {
        throw new ModelRequestError(
          '流在结束事件前断开，回答可能不完整。下一步：重试一次，或检查端点兼容性。',
        )
      }

      if (streamOptions.signal.aborted || stopReason === 'max_tokens') blocks.clear()
      const calls: ToolCall[] = []
      for (const index of [...blocks.keys()].sort((left, right) => left - right)) {
        const block = blocks.get(index)
        if (block === undefined || block.name.length === 0) continue

        let args: unknown = {}
        if (block.args.length > 0) {
          try {
            args = JSON.parse(block.args)
          } catch {
            throw new ModelRequestError(
              `工具参数不是合法 JSON：${block.args.slice(0, 120)}。下一步：检查模型输出`,
            )
          }
        }

        calls.push({ id: block.id.length > 0 ? block.id : `call-${index}`, name: block.name, args })
      }

      for (const call of calls) {
        emitted = true
        yield { type: 'tool_call', call }
      }

      if (finished) await reader.cancel().catch(() => undefined)

      yield {
        type: 'usage',
        inputTokens,
        outputTokens,
        contextWindow: options.contextWindow ?? 200_000,
        ...(cacheReadTokens > 0 ? { cacheReadTokens } : {}),
        ...(cacheWriteTokens > 0 ? { cacheWriteTokens } : {}),
      }

      yield {
        type: 'done',
        reason: streamOptions.signal.aborted
          ? 'aborted'
          : calls.length > 0
            ? 'tool_calls'
            : stopReason === 'max_tokens'
              ? 'length'
              : 'stop',
      }
      return
      }
    } catch (error) {
      if (streamOptions.signal.aborted) {
        yield { type: 'done', reason: 'aborted' }
        return
      }

      if (!emitted && attempt < maxRetries && (!(error instanceof ModelError) || controller.signal.aborted)) {
        retryDelay = retryDelayMs(undefined, attempt, baseRetryMs)
      } else {
        if (controller.signal.aborted) {
          throw new ModelRequestError(`请求超时（${timeoutMs} 毫秒）。下一步：网络恢复后重试`, {
            cause: error,
          })
        }

        if (error instanceof ModelError) throw error

        throw new ModelRequestError(
          `请求失败：${error instanceof Error ? String(error) : '未知原因'}。下一步：检查网络与地址后重试。`,
          { cause: error },
        )
      }
    } finally {
      clearIdleTimer()
      streamOptions.signal.removeEventListener('abort', forwardAbort)
    }

    if (retryWithoutCache) continue
    if (retryDelay !== null) {
      try {
        await sleepImpl(retryDelay, streamOptions.signal)
      } catch {
        // 退避等待期间被用户取消，按中断契约结束流
        if (streamOptions.signal.aborted) {
          yield { type: 'done', reason: 'aborted' }
          return
        }
        throw new ModelRequestError('重试等待被意外中断。下一步：重试请求')
      }
      attempt += 1
      continue
    }
    return
    }
  }

  return {
    stream,
    describe: () => ({
      model: options.model,
      ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
      efforts: effortsForModel(options.model),
    }),
  }
}
