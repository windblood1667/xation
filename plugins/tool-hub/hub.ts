import type {
  ToolCall,
  ToolChunk,
  ToolDescriptor,
  ToolStreamOptions,
} from './contracts/tool/types.ts'

export interface SourceClient {
  readonly name: string
  list(): Promise<readonly ToolDescriptor[]>
  call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string>
  stream?(
    name: string,
    args: Record<string, unknown>,
    options?: ToolStreamOptions,
  ): AsyncIterable<ToolChunk>
  approve?(input: { readonly id: string; readonly decision: string }): Promise<{ readonly ok: boolean }>
  setWorkspace?(path: string): Promise<{ workspace: string; warnings?: readonly string[] }>
  describe?(): Promise<unknown>
  reload?(): Promise<unknown>
}

export interface Hub {
  list(): Promise<readonly ToolDescriptor[]>
  call(call: ToolCall, signal?: AbortSignal): Promise<string>
  stream(call: ToolCall, options?: ToolStreamOptions): AsyncIterable<ToolChunk>
  approve(input: { readonly id: string; readonly decision: string }): Promise<{ readonly ok: boolean }>
  setWorkspace(path: string): Promise<{ workspace: string; warnings: readonly string[] }>
  sources(): Promise<readonly { readonly name: string; readonly info: unknown }[]>
  reloadSource(name: string): Promise<unknown>
  invalidate(): void
  describe(): {
    readonly capability: string
    readonly version: string
    readonly methods: readonly string[]
    readonly sources: readonly string[]
    readonly tools: readonly string[]
    readonly errors: readonly string[]
  }
}

function isMissingMethod(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.message.includes('没有这个方法') || error.message.includes('MethodNotFound')
}

export function createHub(sources: readonly SourceClient[] | (() => readonly SourceClient[])): Hub {
  const currentSources = (): readonly SourceClient[] =>
    typeof sources === 'function' ? sources() : sources
  let cached: { descriptors: readonly ToolDescriptor[]; byName: Map<string, SourceClient> } | null = null
  let errors: string[] = []
  const pendingApprovals = new Map<string, SourceClient>()
  const streamUnsupported = new WeakSet<SourceClient>()

  async function refresh(): Promise<{
    descriptors: readonly ToolDescriptor[]
    byName: Map<string, SourceClient>
  }> {
    const active = currentSources()
    const results = await Promise.allSettled(
      active.map(async (source) => ({ source, tools: await source.list() })),
    )
    const descriptors: ToolDescriptor[] = []
    const byName = new Map<string, SourceClient>()
    const nextErrors: string[] = []

    for (const result of results) {
      if (result.status === 'rejected') {
        nextErrors.push(
          result.reason instanceof Error ? result.reason.message : String(result.reason),
        )
        continue
      }

      for (const tool of result.value.tools) {
        const existing = byName.get(tool.name)
        if (existing !== undefined) {
          throw new Error(
            `工具名冲突：${tool.name}（${existing.name} 与 ${result.value.source.name}）。下一步：移除其中一个工具来源，或给工具改名`,
          )
        }
        byName.set(tool.name, result.value.source)
        descriptors.push(tool)
      }
    }

    errors = nextErrors
    cached = { descriptors, byName }
    return cached
  }

  async function resolveSource(name: string): Promise<SourceClient> {
    let current = cached ?? (await refresh())
    let source = current.byName.get(name)

    if (source === undefined) {
      current = await refresh()
      source = current.byName.get(name)
    }
    if (source === undefined) {
      throw new Error(`没有这个工具：${name}。下一步：向 list 查询可用工具`)
    }
    return source
  }

  return {
    async list() {
      return (await refresh()).descriptors
    },

    async call(call, signal) {
      signal?.throwIfAborted()
      const source = await resolveSource(call.name)
      signal?.throwIfAborted()
      return source.call(call.name, call.args, signal)
    },

    async *stream(call, options) {
      options?.signal?.throwIfAborted()
      const source = await resolveSource(call.name)
      options?.signal?.throwIfAborted()

      if (source.stream === undefined || streamUnsupported.has(source)) {
        const output = await source.call(call.name, call.args, options?.signal)
        yield { type: 'result', output }
        return
      }

      const ownedApprovalIds = new Set<string>()
      let yieldedAny = false
      try {
        for await (const chunk of source.stream(call.name, call.args, options)) {
          yieldedAny = true
          if (chunk.type === 'approval') {
            pendingApprovals.set(chunk.request.id, source)
            ownedApprovalIds.add(chunk.request.id)
          }
          yield chunk
        }
      } catch (error) {
        if (!yieldedAny && isMissingMethod(error)) {
          streamUnsupported.add(source)
          const output = await source.call(call.name, call.args, options?.signal)
          yield { type: 'result', output }
          return
        }
        throw error
      } finally {
        for (const id of ownedApprovalIds) {
          pendingApprovals.delete(id)
        }
      }
    },

    async approve(input) {
      const source = pendingApprovals.get(input.id)
      if (source === undefined || source.approve === undefined) {
        return { ok: false }
      }
      pendingApprovals.delete(input.id)
      return source.approve(input)
    },

    async setWorkspace(path) {
      const active = currentSources()
      const warnings: string[] = []
      let succeeded = 0

      for (const source of active) {
        if (source.setWorkspace === undefined) continue
        try {
          const result = await source.setWorkspace(path)
          succeeded += 1
          if (result.warnings !== undefined) warnings.push(...result.warnings)
        } catch (error) {
          warnings.push(
            `${source.name}：${error instanceof Error ? error.message : String(error)}`,
          )
        }
      }

      cached = null
      if (active.length > 0 && succeeded === 0) {
        throw new Error(
          `所有工具来源都切换失败：${warnings.join('；')}。下一步：检查工具插件状态`,
        )
      }

      return { workspace: path, warnings }
    },

    async sources() {
      const active = currentSources()
      return Promise.all(
        active.map(async (source) => {
          if (source.describe === undefined) return { name: source.name, info: null }
          try {
            return { name: source.name, info: await source.describe() }
          } catch (error) {
            return {
              name: source.name,
              info: { error: error instanceof Error ? error.message : String(error) },
            }
          }
        }),
      )
    },

    async reloadSource(name) {
      const source = currentSources().find((entry) => entry.name === name)
      if (source === undefined) {
        throw new Error(`没有这个工具来源：${name}。下一步：先查看工具来源列表`)
      }
      if (source.reload === undefined) {
        throw new Error(`工具来源 ${name} 不支持重新加载。下一步：重启应用`)
      }
      cached = null
      return source.reload()
    },

    invalidate() {
      cached = null
    },

    describe() {
      return {
        capability: 'tool',
        version: '1.0.0',
        methods: ['list', 'call', 'stream', 'approve'],
        sources: currentSources().map((source) => source.name),
        tools: cached?.descriptors.map((tool) => tool.name) ?? [],
        errors,
      }
    },
  }
}
