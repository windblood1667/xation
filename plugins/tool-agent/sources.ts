import type { Client } from '../../sdk/src/index.ts'
import type { ToolDescriptor } from './contracts/tool/types.ts'

export interface ToolSourceSpec {
  readonly name: string
  readonly client: Client
}

export interface WorkspaceResult {
  readonly workspace: string
  readonly warnings?: readonly string[]
}

export interface ToolSources {
  list(): Promise<readonly ToolDescriptor[]>
  call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string>
  setWorkspace(path: string): Promise<{ workspace: string; warnings: readonly string[] }>
  names(): readonly string[]
  describe(): Promise<readonly { readonly name: string; readonly info: unknown }[]>
}

export function createToolSources(specs: readonly ToolSourceSpec[]): ToolSources {
  async function listFor(spec: ToolSourceSpec): Promise<readonly ToolDescriptor[]> {
    return (await spec.client.call('list', {}, { idempotent: true })) as readonly ToolDescriptor[]
  }

  async function callOn(
    spec: ToolSourceSpec,
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<string> {
    return (await spec.client.call(
      'call',
      { name, args },
      signal === undefined ? {} : { signal },
    )) as string
  }

  return {
    names: () => specs.map((spec) => spec.name),

    async list() {
      const results = await Promise.allSettled(
        specs.map(async (spec) => ({ spec, tools: await listFor(spec) })),
      )
      const descriptors: ToolDescriptor[] = []
      const owners = new Map<string, string>()

      for (const result of results) {
        if (result.status === 'rejected') continue
        for (const tool of result.value.tools) {
          const existing = owners.get(tool.name)
          if (existing !== undefined) {
            throw new Error(
              `工具名冲突：${tool.name}（${existing} 与 ${result.value.spec.name}）。下一步：移除其中一个工具来源，或给工具改名`,
            )
          }
          owners.set(tool.name, result.value.spec.name)
          descriptors.push(tool)
        }
      }

      return descriptors
    },

    async call(name, args, signal) {
      signal?.throwIfAborted()
      const results = await Promise.allSettled(
        specs.map(async (spec) => ({ spec, tools: await listFor(spec) })),
      )
      for (const result of results) {
        if (result.status === 'rejected') continue
        if (!result.value.tools.some((tool) => tool.name === name)) continue
        signal?.throwIfAborted()
        return callOn(result.value.spec, name, args, signal)
      }
      throw new Error(`没有这个工具：${name}。下一步：向 list 查询可用工具`)
    },

    async setWorkspace(path) {
      let workspace = path
      const warnings: string[] = []
      let succeeded = 0

      for (const spec of specs) {
        try {
          const result = (await spec.client.call('setWorkspace', { path })) as WorkspaceResult | null
          succeeded += 1
          if (result !== null && typeof result.workspace === 'string' && result.workspace.length > 0) {
            workspace = result.workspace
          }
          if (result?.warnings !== undefined) warnings.push(...result.warnings)
        } catch (error) {
          warnings.push(`${spec.name}：${error instanceof Error ? error.message : String(error)}`)
        }
      }

      if (specs.length > 0 && succeeded === 0) {
        throw new Error(
          `所有工具来源都切换失败：${warnings.join('；')}。下一步：检查工具插件状态`,
        )
      }

      return { workspace, warnings }
    },

    async describe() {
      return Promise.all(
        specs.map(async (spec) => {
          try {
            return { name: spec.name, info: await spec.client.call('describe', {}) }
          } catch (error) {
            return {
              name: spec.name,
              info: { error: error instanceof Error ? error.message : String(error) },
            }
          }
        }),
      )
    },
  }
}

export function createHubToolSources(
  toolClient: Client,
  exclude: readonly string[] = ['agent'],
): ToolSources {
  const excluded = new Set(exclude)

  return {
    names: () => ['tool'],

    async list() {
      const descriptors = (await toolClient.call('list', {}, { idempotent: true })) as readonly ToolDescriptor[]
      return descriptors.filter((tool) => !excluded.has(tool.name))
    },

    async call(name, args, signal) {
      signal?.throwIfAborted()
      if (excluded.has(name)) {
        throw new Error(`子代理不能调用 ${name}。下一步：直接使用其他工作区工具`)
      }
      return (await toolClient.call(
        'call',
        { name, args },
        signal === undefined ? {} : { signal },
      )) as string
    },

    async setWorkspace(path) {
      // tool-hub 会向全部工具来源广播 setWorkspace，这里不能反向调用以免无限递归。
      return { workspace: path, warnings: [] }
    },

    async describe() {
      // tool-hub.sources() 会调用本插件的 describe，这里不能反向调用以免死锁。
      return []
    },
  }
}
