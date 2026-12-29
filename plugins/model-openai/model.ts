import { parseSseEvents } from './sse.ts'
import {
  ModelError,
  ModelNotConfiguredError,
  ModelRequestError,
  ProtocolUnsupportedError,
  describeError,
  extractError,
  isRecord,
} from './errors.ts'
import {
  chatCompletionsUnsupported,
  parseModelProtocol,
  protocolEndpoint,
} from './protocol.ts'
import type { ModelProtocol } from './protocol.ts'
import { streamResponses } from './responses.ts'
import {
  DEFAULT_BASE_RETRY_MS,
  DEFAULT_MAX_RETRIES,
  RETRYABLE_STATUSES,
  abortableSleep,
  retryDelayMs,
} from './retry.ts'
import type { SleepImpl } from './retry.ts'
import type { ChatMessage, ChatModel, EffortLevel, ModelChunk, ModelRequest, ToolCall } from './types.ts'
import { effortsForModel } from './metadata.ts'

export {
  ModelError,
  ModelNotConfiguredError,
  ModelRequestError,
  ProtocolUnsupportedError,
} from './errors.ts'
export type { ModelProtocol } from './protocol.ts'

export interface ModelOptions {
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly protocol?: ModelProtocol | string
  readonly contextWindow?: number
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
  readonly maxRetries?: number
  readonly baseRetryMs?: number
  readonly sleepImpl?: SleepImpl
}

interface ToolDelta {
  readonly index: number
  readonly id: string | undefined
  readonly name: string | undefined
  readonly arguments: string | undefined
}

interface InterpretedEvent {
  readonly finished: boolean
  readonly text: string | undefined
  readonly thinking: string | undefined
  readonly truncated: boolean
  readonly finishReason: string | undefined
  readonly toolDeltas: readonly ToolDelta[]
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly cacheReadTokens?: number } | null
}

function missingFields(options: ModelOptions, model: string): string[] {
  const missing: string[] = []
  if (options.baseUrl.length === 0) missing.push('XATION_BASE_URL')
  if (options.apiKey.length === 0) missing.push('XATION_API_KEY')
  if (model.length === 0) missing.push('XATION_MODEL')
  return missing
}

function toolDeltasOf(choice: Record<string, unknown>): ToolDelta[] {
  const delta = choice['delta']
  if (!isRecord(delta)) return []

  const calls = delta['tool_calls']
  if (!Array.isArray(calls)) return []

  const deltas: ToolDelta[] = []
  for (const raw of calls) {
    if (!isRecord(raw)) continue
    const index = typeof raw['index'] === 'number' ? raw['index'] : 0
    const callId = typeof raw['id'] === 'string' ? raw['id'] : undefined
    const fn = raw['function']
    const name = isRecord(fn) && typeof fn['name'] === 'string' ? fn['name'] : undefined
    const args = isRecord(fn) && typeof fn['arguments'] === 'string' ? fn['arguments'] : undefined
    deltas.push({ index, id: callId, name, arguments: args })
  }

  return deltas
}

function usageFrom(parsed: Record<string, unknown>): {
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
} | null {
  const usage = parsed['usage']
  if (!isRecord(usage)) return null

  const inputTokens = usage['prompt_tokens']
  const outputTokens = usage['completion_tokens']
  if (typeof inputTokens !== 'number' || typeof outputTokens !== 'number') return null

  const details = usage['prompt_tokens_details']
  const cached = isRecord(details) ? details['cached_tokens'] : undefined
  return {
    inputTokens,
    outputTokens,
    ...(typeof cached === 'number' && cached > 0 ? { cacheReadTokens: cached } : {}),
  }
}

function interpretEvent(event: string): InterpretedEvent {
  const empty = {
    finished: false,
    text: undefined,
    thinking: undefined,
    truncated: false,
    finishReason: undefined,
    toolDeltas: [],
    usage: null,
  } as const

  if (event === '[DONE]') {
    return { ...empty, finished: true }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(event)
  } catch {
    throw new ModelRequestError(
      '流式数据无法解析。下一步：确认端点兼容 OpenAI 流式格式，或反馈给提供方。',
    )
  }

  if (!isRecord(parsed)) return empty

  if ('error' in parsed) {
    const detail = isRecord(parsed['error']) ? parsed['error']['message'] : parsed['error']
    throw new ModelRequestError(
      `服务端在流中报错：${typeof detail === 'string' ? detail : '未说明原因'}。下一步：检查配额或上下文长度后重试。`,
    )
  }

  const usage = usageFrom(parsed)
  const choices = parsed['choices']
  if (!Array.isArray(choices) || choices.length === 0) {
    return { ...empty, usage }
  }

  const choice = choices[0]
  if (!isRecord(choice)) {
    return { ...empty, usage }
  }

  const delta = choice['delta']
  const content = isRecord(delta) ? delta['content'] : undefined
  const reasoning = isRecord(delta)
    ? (delta['reasoning_content'] ?? delta['reasoning'])
    : undefined
  const finishReason = typeof choice['finish_reason'] === 'string' ? choice['finish_reason'] : undefined

  return {
    finished: false,
    text: typeof content === 'string' ? content : undefined,
    thinking: typeof reasoning === 'string' ? reasoning : undefined,
    truncated: finishReason === 'length',
    finishReason,
    toolDeltas: toolDeltasOf(choice),
    usage,
  }
}

function wireMessages(
  messages: ModelRequest['messages'],
  reasoning: string | null,
): readonly Record<string, unknown>[] {
  let lastToolCall = -1
  messages.forEach((message, index) => {
    if (message.role === 'assistant' && (message.toolCalls?.length ?? 0) > 0) lastToolCall = index
  })

  return messages.map((message, index) => {
    if (message.role === 'tool') {
      return {
        role: 'tool',
        content: message.content,
        tool_call_id: message.toolCallId ?? '',
      }
    }

    if (message.role === 'assistant' && message.toolCalls !== undefined && message.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: message.content,
        ...(reasoning === null ? {} : { reasoning_content: index === lastToolCall ? reasoning : '' }),
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) },
        })),
      }
    }

    if (message.role === 'user' && (message.images?.length ?? 0) > 0) {
      const content: unknown[] = []
      if (message.content.length > 0) {
        content.push({ type: 'text', text: message.content })
      }
      for (const image of message.images ?? []) {
        content.push({
          type: 'image_url',
          image_url: {
            url: `data:${image.mimeType};base64,${image.data}`,
          },
        })
      }
      return { role: 'user', content }
    }

    return { role: message.role, content: message.content }
  })
}

function openAiEffort(effort: EffortLevel | undefined): string | undefined {
  return effort === 'low' || effort === 'medium' || effort === 'high' ? effort : undefined
}

// `auto` (provider/model default) and unsupported levels deliberately omit
// `reasoning_effort`; `undefined` means effort is off.

function chatRequestBody(
  request: ModelRequest,
  model: string,
  reasoning: string | null,
): string {
  const effort = openAiEffort(request.effort)
  return JSON.stringify({
    model,
    messages: wireMessages(request.messages, reasoning),
    stream: true,
    stream_options: { include_usage: true },
    ...(effort === undefined ? {} : { reasoning_effort: effort }),
    ...(request.tools === undefined || request.tools.length === 0
      ? {}
      : {
          tools: request.tools.map((tool) => ({
            type: 'function',
            function: {
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            },
          })),
          tool_choice: 'auto',
        }),
  })
}

export function createModel(options: ModelOptions): ChatModel {
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 60_000
  const maxRetries = Math.max(0, Math.floor(options.maxRetries ?? DEFAULT_MAX_RETRIES))
  const baseRetryMs = Math.max(0, Math.floor(options.baseRetryMs ?? DEFAULT_BASE_RETRY_MS))
  const sleepImpl = options.sleepImpl ?? abortableSleep
  const url = protocolEndpoint(options.baseUrl, 'chat-completions')
  const requestedProtocol = parseModelProtocol(options.protocol)
  let preferredProtocol: Exclude<ModelProtocol, 'auto'> | null =
    requestedProtocol === 'auto' ? null : requestedProtocol
  let withReasoning = false
  let lastThinking = ''

  const responsesOptions = {
    baseUrl: options.baseUrl,
    apiKey: options.apiKey,
    model: options.model,
    ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
    fetchImpl,
    timeoutMs,
    maxRetries,
    baseRetryMs,
    sleepImpl,
  }

  async function* chatStream(
    request: ModelRequest,
    streamOptions: { signal: AbortSignal },
  ): AsyncIterable<ModelChunk> {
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

      try {
        resetIdleTimer()
        const hasToolCalls = request.messages.some(
          (message) => message.role === 'assistant' && (message.toolCalls?.length ?? 0) > 0,
        )

        const send = (reasoning: boolean): Promise<Response> =>
          fetchImpl(url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${options.apiKey}`,
            },
            body: chatRequestBody(request, request.model ?? options.model, reasoning ? lastThinking : null),
            signal: controller.signal,
          })

        let response = await send(withReasoning)
        resetIdleTimer()

        if (!response.ok) {
          const body = await response.text()
          const detail = extractError(body)
          if (chatCompletionsUnsupported(response.status, `${body}\n${detail}`)) {
            throw new ProtocolUnsupportedError('chat-completions', response.status, body)
          }
          const retryableReasoning = !withReasoning && hasToolCalls && /reasoning_content/i.test(body)
          if (retryableReasoning) {
            withReasoning = true
            resetIdleTimer()
            response = await send(true)
            resetIdleTimer()
            if (!response.ok) {
              const retryBody = await response.text()
              const retryDetail = extractError(retryBody)
              if (chatCompletionsUnsupported(response.status, `${retryBody}\n${retryDetail}`)) {
                throw new ProtocolUnsupportedError('chat-completions', response.status, retryBody)
              }
              if (
                RETRYABLE_STATUSES.has(response.status) &&
                attempt < maxRetries &&
                !emitted &&
                !streamOptions.signal.aborted
              ) {
                retryDelay = retryDelayMs(response, attempt, baseRetryMs)
              } else {
                throw new ModelRequestError(
                  `请求失败（${response.status}）：${retryDetail}。下一步：检查密钥、地址与模型名后重试。`,
                )
              }
            }
          } else if (
            RETRYABLE_STATUSES.has(response.status) &&
            attempt < maxRetries &&
            !emitted &&
            !streamOptions.signal.aborted
          ) {
            retryDelay = retryDelayMs(response, attempt, baseRetryMs)
          } else {
            throw new ModelRequestError(
              `请求失败（${response.status}）：${detail}。下一步：检查密钥、地址与模型名后重试。`,
            )
          }
        }

        if (retryDelay === null) {
          if (response.body === null) {
            throw new ModelRequestError('响应没有内容。下一步：确认服务端支持流式输出后重试。')
          }

          const reader = response.body.getReader()
          const decoder = new TextDecoder()
          const texts: string[] = []
          const thinkingTexts: string[] = []
          const toolCalls = new Map<number, { id: string; name: string; args: string }>()
          let buffer = ''
          let finished = false
          let truncated = false
          let usageRef: { inputTokens: number; outputTokens: number; cacheReadTokens?: number } | null = null

          const consume = (events: readonly string[]): void => {
            for (const event of events) {
              const interpreted = interpretEvent(event)
              if (interpreted.finished) {
                finished = true
                return
              }
              if (interpreted.usage !== null) usageRef = interpreted.usage
              if (interpreted.text !== undefined) texts.push(interpreted.text)
              if (interpreted.thinking !== undefined) {
                withReasoning = true
                lastThinking += interpreted.thinking
                thinkingTexts.push(interpreted.thinking)
              }
              if (interpreted.truncated) truncated = true

              for (const delta of interpreted.toolDeltas) {
                const current = toolCalls.get(delta.index) ?? { id: '', name: '', args: '' }
                toolCalls.set(delta.index, {
                  id: delta.id ?? current.id,
                  name: delta.name ?? current.name,
                  args: current.args + (delta.arguments ?? ''),
                })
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

            for (const text of thinkingTexts.splice(0)) {
              if (text.length > 0) {
                emitted = true
                yield { type: 'thinking', text }
              }
            }
            for (const text of texts.splice(0)) {
              emitted = true
              yield { type: 'text', text }
            }
          }

          if (!finished && !streamOptions.signal.aborted) {
            buffer += decoder.decode()
            const tail = parseSseEvents(`${buffer}\n\n`)
            consume(tail.events)

            if (tail.rest.trim().length > 0) {
              for (const text of texts.splice(0)) {
                emitted = true
                yield { type: 'text', text }
              }
              throw new ModelRequestError(
                '流在半个事件处断开，回答可能不完整。下一步：重试一次，或换一个兼容端点。',
              )
            }
            if (!finished && !truncated) {
              for (const text of texts.splice(0)) {
                emitted = true
                yield { type: 'text', text }
              }
              throw new ModelRequestError(
                '流在结束标记前断开，回答可能不完整。下一步：重试一次，或换一个兼容端点。',
              )
            }
          }

          for (const text of thinkingTexts.splice(0)) {
            if (text.length > 0) {
              emitted = true
              yield { type: 'thinking', text }
            }
          }
          for (const text of texts.splice(0)) {
            emitted = true
            yield { type: 'text', text }
          }

          if (streamOptions.signal.aborted || truncated) toolCalls.clear()
          const calls: ToolCall[] = []
          for (const index of [...toolCalls.keys()].sort((left, right) => left - right)) {
            const entry = toolCalls.get(index)
            if (entry === undefined || entry.name.length === 0) continue

            let args: unknown = {}
            if (entry.args.length > 0) {
              try {
                args = JSON.parse(entry.args)
              } catch {
                throw new ModelRequestError(
                  `工具参数不是合法 JSON：${entry.args.slice(0, 120)}。下一步：检查模型输出或换一个模型`,
                )
              }
            }

            calls.push({ id: entry.id.length > 0 ? entry.id : `call-${index}`, name: entry.name, args })
          }

          for (const call of calls) {
            emitted = true
            yield { type: 'tool_call', call }
          }

          if (finished) {
            await reader.cancel().catch(() => undefined)
          }

          const reported = usageRef as { inputTokens: number; outputTokens: number; cacheReadTokens?: number } | null
          yield {
            type: 'usage',
            inputTokens: reported?.inputTokens ?? 0,
            outputTokens: reported?.outputTokens ?? 0,
            contextWindow: options.contextWindow ?? 128_000,
            ...(reported?.cacheReadTokens === undefined
              ? {}
              : { cacheReadTokens: reported.cacheReadTokens }),
          }

          yield {
            type: 'done',
            reason: streamOptions.signal.aborted
              ? 'aborted'
              : truncated
                ? 'length'
                : calls.length > 0
                  ? 'tool_calls'
                  : 'stop',
          }
          return
        }
      } catch (error) {
        if (streamOptions.signal.aborted) {
          yield { type: 'done', reason: 'aborted' }
          return
        }

        if (error instanceof ProtocolUnsupportedError) throw error

        if (!emitted && attempt < maxRetries && (!(error instanceof ModelError) || controller.signal.aborted)) {
          retryDelay = retryDelayMs(undefined, attempt, baseRetryMs)
        } else {
          if (controller.signal.aborted) {
            throw new ModelRequestError(
              `请求超时（${timeoutMs} 毫秒）。下一步：网络恢复后重试，或调大超时。`,
              { cause: error },
            )
          }

          if (error instanceof ModelError) throw error

          throw new ModelRequestError(`请求失败：${describeError(error)}。下一步：检查网络与地址后重试。`, {
            cause: error,
          })
        }
      } finally {
        clearIdleTimer()
        streamOptions.signal.removeEventListener('abort', forwardAbort)
      }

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

  async function* stream(
    request: ModelRequest,
    streamOptions: { signal: AbortSignal },
  ): AsyncIterable<ModelChunk> {
    const missing = missingFields(options, request.model ?? options.model)
    if (missing.length > 0) throw new ModelNotConfiguredError(missing)

    if (preferredProtocol === 'responses') {
      yield* streamResponses(responsesOptions, request, streamOptions)
      return
    }
    if (preferredProtocol === 'chat-completions') {
      yield* chatStream(request, streamOptions)
      return
    }

    try {
      yield* chatStream(request, streamOptions)
      preferredProtocol = 'chat-completions'
    } catch (error) {
      if (!(error instanceof ProtocolUnsupportedError)) throw error
      preferredProtocol = 'responses'
      yield* streamResponses(responsesOptions, request, streamOptions)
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
