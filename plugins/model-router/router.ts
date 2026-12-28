import type { ModelChunk, ModelRequest } from './contracts/chat-model/types.ts'
import type { DiscoverResult, ModelBackend, ModelDescription, ModelRouter } from './types.ts'

export function normalizeProtocol(value: string | undefined): string {
  const normalized = (value ?? '').trim().toLowerCase()
  if (
    normalized === 'chat' ||
    normalized === 'chat-completions' ||
    normalized === 'chat_completions' ||
    normalized === 'completions'
  ) {
    return 'chat-completions'
  }
  if (normalized === 'response' || normalized === 'responses') return 'responses'
  return normalized
}

function collectProtocols(backends: readonly ModelBackend[]): string[] {
  const seen = new Set<string>()
  for (const backend of backends) {
    if (backend.protocols.length === 0) {
      seen.add(backend.name.toLowerCase())
      continue
    }
    for (const protocol of backend.protocols) {
      const normalized = normalizeProtocol(protocol)
      if (normalized.length > 0) seen.add(normalized)
    }
  }
  return [...seen].sort((left, right) => {
    if (left === 'auto') return -1
    if (right === 'auto') return 1
    return left.localeCompare(right)
  })
}

function pickBackend(backends: readonly ModelBackend[], rawProtocol: string | undefined): ModelBackend {
  const first = backends[0]
  if (first === undefined) {
    throw new Error('没有可用的模型后端。下一步：安装并启用至少一个模型插件')
  }

  const requested = normalizeProtocol(rawProtocol)
  if (requested.length > 0) {
    const matched = backends.find(
      (backend) =>
        backend.protocols.some((item) => normalizeProtocol(item) === requested) ||
        backend.name.toLowerCase() === requested,
    )
    if (matched !== undefined) return matched
    if (requested !== 'auto') {
      const available = collectProtocols(backends).join(', ')
      throw new Error(
        `未找到支持协议 ${requested} 的模型后端（当前可用：${available}）。下一步：切换到已安装的模型协议或安装对应模型插件`,
      )
    }
  }

  return (
    backends.find((backend) =>
      backend.protocols.some((item) => normalizeProtocol(item) === 'auto'),
    ) ?? first
  )
}

function isMissingMethodError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.message.includes('没有这个方法') || error.message.includes('MethodNotFound')
}

export function createModelRouter(getBackends: () => readonly ModelBackend[]): ModelRouter {
  return {
    async *stream(
      request: ModelRequest,
      options: { signal: AbortSignal; protocol?: string },
    ): AsyncIterable<ModelChunk> {
      const backend = pickBackend(getBackends(), options.protocol)
      let sawDone = false

      try {
        for await (const chunk of backend.stream(request, { signal: options.signal })) {
          if (chunk.type === 'done') sawDone = true
          yield chunk
        }
      } catch (error) {
        if (options.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
          if (!sawDone) yield { type: 'done', reason: 'aborted' }
          return
        }
        throw error
      }

      if (options.signal.aborted && !sawDone) {
        yield { type: 'done', reason: 'aborted' }
      }
    },

    async describe(options?: { signal?: AbortSignal; protocol?: string }): Promise<ModelDescription> {
      const backend = pickBackend(getBackends(), options?.protocol)
      return backend.describe(options?.signal)
    },

    async discover(
      input: { readonly baseUrl: string; readonly apiKey: string; readonly protocol?: string },
      signal: AbortSignal,
    ): Promise<DiscoverResult> {
      const backend = pickBackend(getBackends(), input.protocol)
      if (backend.discover === undefined) {
        return { supported: false, models: [] }
      }
      try {
        const models = await backend.discover(
          { baseUrl: input.baseUrl, apiKey: input.apiKey },
          signal,
        )
        return { supported: true, models }
      } catch (error) {
        if (isMissingMethodError(error)) {
          return { supported: false, models: [] }
        }
        throw error
      }
    },

    backends() {
      const current = getBackends()
      return {
        backends: current.map((backend) => ({
          name: backend.name,
          owner: backend.owner,
          protocols: [...backend.protocols],
        })),
        protocols: collectProtocols(current),
      }
    },
  }
}
