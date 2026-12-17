import type { ToolCall, ToolDescriptor } from './contracts/tool/types.ts'

export interface SourceClient {
  readonly name: string
  list(): Promise<readonly ToolDescriptor[]>
  call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string>
  setWorkspace?(path: string): Promise<{ workspace: string; warnings?: readonly string[] }>
  describe?(): Promise<unknown>
  reload?(): Promise<unknown>
}

export interface Hub {
  list(): Promise<readonly ToolDescriptor[]>
  call(call: ToolCall, signal?: AbortSignal): Promise<string>
  setWorkspace(path: string): Promise<{ workspace: string; warnings: readonly string[] }>
  sources(): Promise<readonly { readonly name: string; readonly info: unknown }[]>
  reloadSource(name: string): Promise<unknown>
  describe(): {
    readonly capability: string
    readonly version: string
    readonly sources: readonly string[]
    readonly tools: readonly string[]
    readonly errors: readonly string[]
  }
}

export function createHub(sources: readonly SourceClient[]): Hub {
  let cached: { descriptors: readonly ToolDescriptor[]; byName: Map<string, SourceClient> } | null = null
  let errors: string[] = []

  async function refresh(): Promise<{
    descriptors: readonly ToolDescriptor[]
    byName: Map<string, SourceClient>
  }> {
    const results = await Promise.allSettled(
      sources.map(async (source) => ({ source, tools: await source.list() })),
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

  return {
    async list() {
      return (await refresh()).descriptors
    },

    async call(call, signal) {
      signal?.throwIfAborted()
      let current = cached ?? (await refresh())
      let source = current.byName.get(call.name)

      if (source === undefined) {
        current = await refresh()
        source = current.byName.get(call.name)
      }
      if (source === undefined) {
        throw new Error(`没有这个工具：${call.name}。下一步：向 list 查询可用工具`)
      }

      signal?.throwIfAborted()
      return source.call(call.name, call.args, signal)
    },

    async setWorkspace(path) {
      const warnings: string[] = []
      let succeeded = 0

      for (const source of sources) {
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
      if (sources.length > 0 && succeeded === 0) {
        throw new Error(
          `所有工具来源都切换失败：${warnings.join('；')}。下一步：检查工具插件状态`,
        )
      }

      return { workspace: path, warnings }
    },

    async sources() {
      return Promise.all(
        sources.map(async (source) => {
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
      const source = sources.find((entry) => entry.name === name)
      if (source === undefined) {
        throw new Error(`没有这个工具来源：${name}。下一步：先查看工具来源列表`)
      }
      if (source.reload === undefined) {
        throw new Error(`工具来源 ${name} 不支持重新加载。下一步：重启应用`)
      }
      cached = null
      return source.reload()
    },

    describe() {
      return {
        capability: 'tool',
        version: '1.0.0',
        sources: sources.map((source) => source.name),
        tools: cached?.descriptors.map((tool) => tool.name) ?? [],
        errors,
      }
    },
  }
}
