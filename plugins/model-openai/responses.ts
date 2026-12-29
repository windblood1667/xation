import { parseSseEvents } from './sse.ts'
import {
  ModelRequestError,
  describeError,
  extractError,
  isRecord,
} from './errors.ts'
import { protocolEndpoint } from './protocol.ts'
import {
  DEFAULT_BASE_RETRY_MS,
  DEFAULT_MAX_RETRIES,
  RETRYABLE_STATUSES,
  abortableSleep,
  retryDelayMs,
} from './retry.ts'
import type { SleepImpl } from './retry.ts'
import type { ModelChunk, ModelRequest, ToolCall } from './types.ts'

export interface ResponsesOptions {
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly contextWindow?: number
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
  readonly maxRetries?: number
  readonly baseRetryMs?: number
  readonly sleepImpl?: SleepImpl
}

interface CallState {
  readonly order: number
  id: string
  name: string
  args: string
}

interface ResponseStreamState {
  readonly calls: Map<string, CallState>
  readonly texts: string[]
  readonly thinkingTexts: string[]
  completed: boolean
  truncated: boolean
  sawText: boolean
  sawThinking: boolean
  nextOrder: number
  usage: { readonly inputTokens: number; readonly outputTokens: number; readonly cacheReadTokens?: number } | null
}

function responsesInput(messages: ModelRequest['messages']): Record<string, unknown>[] {
  const input: Record<string, unknown>[] = []
  for (const message of messages) {
    if (message.role === 'tool') {
      input.push({
        type: 'function_call_output',
        call_id: message.toolCallId ?? '',
        output: message.content,
      })
      continue
    }

    if (message.role === 'assistant') {
      if (message.content.length > 0) {
        input.push({ role: 'assistant', content: message.content })
      }
      for (const call of message.toolCalls ?? []) {
        input.push({
          type: 'function_call',
          call_id: call.id,
          name: call.name,
          arguments: JSON.stringify(call.args ?? {}),
        })
      }
      continue
    }

    if (message.role === 'user' && (message.images?.length ?? 0) > 0) {
      const content: unknown[] = []
      if (message.content.length > 0) {
        content.push({ type: 'input_text', text: message.content })
      }
      for (const image of message.images ?? []) {
        content.push({
          type: 'input_image',
          image_url: `data:${image.mimeType};base64,${image.data}`,
        })
      }
      input.push({ role: 'user', content })
      continue
    }

    input.push({ role: message.role, content: message.content })
  }
  return input
}

function openAiEffort(effort: ModelRequest['effort']): string | undefined {
  return effort === 'low' || effort === 'medium' || effort === 'high' ? effort : undefined
}

export function responsesRequestBody(request: ModelRequest, model: string): string {
  const effort = openAiEffort(request.effort)
  return JSON.stringify({
    model,
    input: responsesInput(request.messages),
    stream: true,
    ...(effort === undefined ? {} : { reasoning: { effort } }),
    ...(request.tools === undefined || request.tools.length === 0
      ? {}
      : {
          tools: request.tools.map((tool) => ({
            type: 'function',
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
          })),
          tool_choice: 'auto',
        }),
  })
}

function itemKey(data: Record<string, unknown>, item?: Record<string, unknown>): string {
  const itemId =
    typeof item?.['id'] === 'string'
      ? item['id']
      : typeof data['item_id'] === 'string'
        ? data['item_id']
        : ''
  if (itemId.length > 0) return itemId
  if (typeof data['output_index'] === 'number') return `index:${data['output_index']}`
  return ''
}

function updateCall(
  state: ResponseStreamState,
  key: string,
  patch: {
    readonly id?: string
    readonly name?: string
    readonly args?: string
    readonly replaceArgs?: boolean
    readonly order?: number
  },
): CallState {
  const existing = state.calls.get(key)
  const entry =
    existing ??
    {
      order: patch.order ?? state.nextOrder++,
      id: '',
      name: '',
      args: '',
    }
  if (existing === undefined) state.calls.set(key, entry)
  if (patch.id !== undefined && patch.id.length > 0) entry.id = patch.id
  if (patch.name !== undefined && patch.name.length > 0) entry.name = patch.name
  if (patch.args !== undefined) {
    entry.args = patch.replaceArgs === true ? patch.args : `${entry.args}${patch.args}`
  }
  return entry
}

function usageOf(record: Record<string, unknown>): {
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
} | null {
  const usage = record['usage']
  if (!isRecord(usage)) return null
  const inputTokens = usage['input_tokens']
  const outputTokens = usage['output_tokens']
  if (typeof inputTokens !== 'number' || typeof outputTokens !== 'number') return null
  const details = usage['input_tokens_details']
  const cached = isRecord(details) ? details['cached_tokens'] : undefined
  return {
    inputTokens,
    outputTokens,
    ...(typeof cached === 'number' && cached > 0 ? { cacheReadTokens: cached } : {}),
  }
}

function errorDetail(value: unknown): string {
  if (!isRecord(value)) return typeof value === 'string' ? value : '未说明原因'
  const message = value['message']
  return typeof message === 'string' && message.length > 0 ? message : '未说明原因'
}

function collectFinalOutput(state: ResponseStreamState, response: Record<string, unknown>): void {
  const output = response['output']
  if (!Array.isArray(output)) return
  const finalTexts: string[] = []
  const finalThinking: string[] = []

  for (const raw of output) {
    if (!isRecord(raw)) continue
    if (raw['type'] === 'function_call') {
      const id = typeof raw['id'] === 'string' ? raw['id'] : ''
      const callId = typeof raw['call_id'] === 'string' ? raw['call_id'] : ''
      const existingKey = [...state.calls.entries()].find(
        ([key, entry]) =>
          (id.length > 0 && key === id) || (callId.length > 0 && entry.id === callId),
      )?.[0]
      const key =
        existingKey ??
        (id.length > 0 ? id : callId.length > 0 ? callId : `call:${state.nextOrder}`)
      updateCall(state, key, {
        ...(callId.length > 0 ? { id: callId } : {}),
        ...(typeof raw['name'] === 'string' ? { name: raw['name'] } : {}),
        ...(typeof raw['arguments'] === 'string'
          ? { args: raw['arguments'], replaceArgs: true }
          : {}),
      })
      continue
    }

    if (raw['type'] === 'message' && !state.sawText) {
      const content = raw['content']
      if (!Array.isArray(content)) continue
      for (const part of content) {
        if (!isRecord(part)) continue
        const text = part['text']
        if (typeof text === 'string' && (part['type'] === 'output_text' || part['type'] === 'text')) {
          finalTexts.push(text)
        }
      }
      continue
    }

    if (raw['type'] === 'reasoning' && !state.sawThinking) {
      const summary = raw['summary']
      if (!Array.isArray(summary)) continue
      for (const part of summary) {
        if (!isRecord(part)) continue
        const text = part['text']
        if (typeof text === 'string') finalThinking.push(text)
      }
    }
  }

  if (finalTexts.length > 0) {
    state.texts.push(...finalTexts)
    state.sawText = true
  }
  if (finalThinking.length > 0) {
    state.thinkingTexts.push(...finalThinking)
    state.sawThinking = true
  }
}

function completeResponse(state: ResponseStreamState, response: Record<string, unknown>): void {
  state.usage = usageOf(response) ?? state.usage
  collectFinalOutput(state, response)
  const incomplete = isRecord(response['incomplete_details'])
    ? response['incomplete_details']['reason']
    : undefined
  state.truncated =
    incomplete === 'max_output_tokens' ||
    (response['status'] === 'incomplete' && incomplete === undefined)
  state.completed = true
}

function consumeResponseEvent(state: ResponseStreamState, raw: string): void {
  if (raw === '[DONE]') {
    state.completed = true
    return
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new ModelRequestError(
      'Responses 流式数据无法解析。下一步：确认中转站兼容 OpenAI Responses 流式格式后重试。',
    )
  }
  if (!isRecord(parsed)) return

  const type = typeof parsed['type'] === 'string' ? parsed['type'] : ''
  const delta = parsed['delta']

  if (type === 'response.output_text.delta' && typeof delta === 'string') {
    state.texts.push(delta)
    if (delta.length > 0) state.sawText = true
    return
  }

  if (
    (type === 'response.reasoning_summary_text.delta' ||
      type === 'response.reasoning_text.delta') &&
    typeof delta === 'string'
  ) {
    state.thinkingTexts.push(delta)
    if (delta.length > 0) state.sawThinking = true
    return
  }

  if (
    type === 'response.output_text.done' &&
    typeof parsed['text'] === 'string' &&
    parsed['text'].length > 0 &&
    !state.sawText
  ) {
    state.texts.push(parsed['text'])
    state.sawText = true
    return
  }

  if (type === 'response.output_item.added' || type === 'response.output_item.done') {
    const item = parsed['item']
    if (!isRecord(item) || item['type'] !== 'function_call') return
    const key = itemKey(parsed, item)
    if (key.length === 0) return
    updateCall(state, key, {
      ...(typeof parsed['output_index'] === 'number'
        ? { order: parsed['output_index'] }
        : {}),
      ...(typeof item['call_id'] === 'string' ? { id: item['call_id'] } : {}),
      ...(typeof item['name'] === 'string' ? { name: item['name'] } : {}),
      ...(typeof item['arguments'] === 'string'
        ? {
            args: item['arguments'],
            replaceArgs: type === 'response.output_item.done',
          }
        : {}),
    })
    return
  }

  if (type === 'response.function_call_arguments.delta') {
    const key = itemKey(parsed)
    if (key.length === 0 || typeof delta !== 'string') return
    updateCall(state, key, {
      ...(typeof parsed['output_index'] === 'number'
        ? { order: parsed['output_index'] }
        : {}),
      args: delta,
    })
    return
  }

  if (type === 'response.function_call_arguments.done') {
    const key = itemKey(parsed)
    if (key.length === 0) return
    updateCall(state, key, {
      ...(typeof parsed['call_id'] === 'string' ? { id: parsed['call_id'] } : {}),
      ...(typeof parsed['name'] === 'string' ? { name: parsed['name'] } : {}),
      ...(typeof parsed['arguments'] === 'string'
        ? { args: parsed['arguments'], replaceArgs: true }
        : {}),
    })
    return
  }

  if (type === 'response.completed' || type === 'response.incomplete') {
    const response = isRecord(parsed['response']) ? parsed['response'] : {}
    completeResponse(state, response)
    if (type === 'response.incomplete') state.truncated = true
    return
  }

  if (type === 'response.failed') {
    const response = isRecord(parsed['response']) ? parsed['response'] : {}
    const detail = errorDetail(response['error'] ?? parsed['error'])
    throw new ModelRequestError(
      `Responses 服务端报错：${detail}。下一步：检查模型是否支持 Responses 协议、配额和上下文长度后重试。`,
    )
  }

  if (type === 'error' || (parsed['error'] !== undefined && parsed['error'] !== null)) {
    throw new ModelRequestError(
      `Responses 服务端报错：${errorDetail(parsed['error'])}。下一步：检查模型是否支持 Responses 协议后重试。`,
    )
  }
}

function flush(
  state: ResponseStreamState,
): Array<Extract<ModelChunk, { type: 'thinking' | 'text' }>> {
  const chunks: Array<Extract<ModelChunk, { type: 'thinking' | 'text' }>> = []
  for (const text of state.thinkingTexts.splice(0)) {
    if (text.length > 0) chunks.push({ type: 'thinking', text })
  }
  for (const text of state.texts.splice(0)) {
    if (text.length > 0) chunks.push({ type: 'text', text })
  }
  return chunks
}

function toolCallsOf(state: ResponseStreamState): ToolCall[] {
  const calls: ToolCall[] = []
  for (const entry of [...state.calls.values()].sort((left, right) => left.order - right.order)) {
    if (entry.name.length === 0) continue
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
    calls.push({
      id: entry.id.length > 0 ? entry.id : `call-${entry.order}`,
      name: entry.name,
      args,
    })
  }
  return calls
}

export async function* streamResponses(
  options: ResponsesOptions,
  request: ModelRequest,
  streamOptions: { signal: AbortSignal },
): AsyncIterable<ModelChunk> {
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 60_000
  const maxRetries = Math.max(0, Math.floor(options.maxRetries ?? DEFAULT_MAX_RETRIES))
  const baseRetryMs = Math.max(0, Math.floor(options.baseRetryMs ?? DEFAULT_BASE_RETRY_MS))
  const sleepImpl = options.sleepImpl ?? abortableSleep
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
      const response = await fetchImpl(protocolEndpoint(options.baseUrl, 'responses'), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${options.apiKey}`,
        },
        body: responsesRequestBody(request, request.model ?? options.model),
        signal: controller.signal,
      })
      resetIdleTimer()

      if (!response.ok) {
        const body = await response.text()
        if (
          RETRYABLE_STATUSES.has(response.status) &&
          attempt < maxRetries &&
          !emitted &&
          !streamOptions.signal.aborted
        ) {
          retryDelay = retryDelayMs(response, attempt, baseRetryMs)
        } else {
          throw new ModelRequestError(
            `请求失败（${response.status}）：${extractError(body)}。下一步：确认中转站支持 Responses 协议，并检查密钥、地址与模型名后重试。`,
          )
        }
      } else {
        if (response.body === null) {
          throw new ModelRequestError('响应没有内容。下一步：确认服务端支持流式输出后重试。')
        }

        const state: ResponseStreamState = {
          calls: new Map(),
          texts: [],
          thinkingTexts: [],
          completed: false,
          truncated: false,
          sawText: false,
          sawThinking: false,
          nextOrder: 0,
          usage: null,
        }
        const contentType = response.headers.get('content-type') ?? ''
        if (
          contentType.toLowerCase().includes('application/json') &&
          !contentType.toLowerCase().includes('text/event-stream')
        ) {
          const body = await response.text()
          resetIdleTimer()
          let parsed: unknown
          try {
            parsed = JSON.parse(body)
          } catch {
            throw new ModelRequestError(
              'Responses 响应不是合法 JSON。下一步：确认中转站返回标准 Responses 结构后重试。',
            )
          }
          if (!isRecord(parsed)) {
            throw new ModelRequestError(
              'Responses 响应结构不正确。下一步：确认中转站返回标准 Responses JSON 后重试。',
            )
          }
          completeResponse(state, isRecord(parsed['response']) ? parsed['response'] : parsed)
        } else {
          const reader = response.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''

          while (!state.completed) {
            if (streamOptions.signal.aborted) break
            const { done, value } = await reader.read()
            resetIdleTimer()
            if (done) break
            if (value === undefined) continue

            buffer += decoder.decode(value, { stream: true })
            const parsed = parseSseEvents(buffer)
            buffer = parsed.rest
            for (const event of parsed.events) {
              consumeResponseEvent(state, event)
              if (state.completed) break
            }
            for (const chunk of flush(state)) {
              emitted = true
              yield chunk
            }
          }

          if (!state.completed && !streamOptions.signal.aborted) {
            buffer += decoder.decode()
            const tail = parseSseEvents(`${buffer}\n\n`)
            for (const event of tail.events) {
              consumeResponseEvent(state, event)
              if (state.completed) break
            }
            if (tail.rest.trim().length > 0 && !state.completed) {
              for (const chunk of flush(state)) {
                emitted = true
                yield chunk
              }
              throw new ModelRequestError(
                'Responses 流在半个事件处断开，回答可能不完整。下一步：重试一次，或换一个兼容端点。',
              )
            }
          }

          if (state.completed) await reader.cancel().catch(() => undefined)
          if (!state.completed && !streamOptions.signal.aborted) {
            throw new ModelRequestError(
              'Responses 流在完成事件前断开，回答可能不完整。下一步：重试一次，或检查端点兼容性。',
            )
          }
        }

        for (const chunk of flush(state)) {
          emitted = true
          yield chunk
        }
        const calls = streamOptions.signal.aborted || state.truncated ? [] : toolCallsOf(state)
        for (const call of calls) {
          emitted = true
          yield { type: 'tool_call', call }
        }

        yield {
          type: 'usage',
          inputTokens: state.usage?.inputTokens ?? 0,
          outputTokens: state.usage?.outputTokens ?? 0,
          contextWindow: options.contextWindow ?? 128_000,
          ...(state.usage?.cacheReadTokens === undefined
            ? {}
            : { cacheReadTokens: state.usage.cacheReadTokens }),
        }
        yield {
          type: 'done',
          reason: streamOptions.signal.aborted
            ? 'aborted'
            : state.truncated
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
      if (!emitted && attempt < maxRetries && (!(error instanceof ModelRequestError) || controller.signal.aborted)) {
        retryDelay = retryDelayMs(undefined, attempt, baseRetryMs)
      } else {
        if (controller.signal.aborted) {
          throw new ModelRequestError(
            `请求超时（${timeoutMs} 毫秒）。下一步：网络恢复后重试，或调大超时。`,
            { cause: error },
          )
        }
        if (error instanceof ModelRequestError) throw error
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
