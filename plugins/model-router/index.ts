import { serve } from '../../sdk/src/index.ts'
import type { Client, Runtime } from '../../sdk/src/index.ts'
import type { ModelChunk, ModelRequest } from './contracts/chat-model/types.ts'
import { createModelBackendRegistry } from './registry.ts'
import type { AttachedModelBackend } from './registry.ts'
import { createModelRouter } from './router.ts'
import type { ModelBackend, ModelDescription } from './types.ts'

let activeRuntime: Runtime | undefined

function clientBackend(
  name: string,
  owner: string,
  protocols: readonly string[],
  client: Client,
): AttachedModelBackend {
  const backend: ModelBackend = {
    name,
    owner,
    protocols,
    async *stream(request, options) {
      for await (const chunk of client.stream('stream', request, { signal: options.signal })) {
        yield chunk as ModelChunk
      }
    },
    async describe(signal) {
      try {
        const info = (await client.call('describe', {}, signal ? { signal } : {})) as ModelDescription | null
        if (info !== null && typeof info === 'object' && typeof info.model === 'string') {
          return info
        }
        return { model: '' }
      } catch {
        // 旧模型后端可能没有实现 describe；返回空模型描述回退
        return { model: '' }
      }
    },
    async discover(input, signal) {
      const result = await client.call('discover', input, { signal })
      if (!Array.isArray(result)) return []
      return result.filter((item): item is string => typeof item === 'string')
    },
  }
  return { backend, close: () => client.close() }
}

const registry = createModelBackendRegistry((name, owner, protocols, binding) =>
  clientBackend(name, owner, protocols, runtime.peer(`model-${name}`, binding)),
)
const router = createModelRouter(() => registry.backends())

async function resolveActiveProtocol(): Promise<string> {
  const pinned = (process.env['XATION_MODEL_PROTOCOL'] ?? '').trim()
  if (pinned.length > 0) return pinned

  const rt = activeRuntime
  if (rt === undefined || !rt.has('settings')) return ''
  try {
    if (!(await rt.available('settings'))) return ''
    const stored = (await rt.client('settings').call('all', {})) as Record<string, string>
    return (stored['model.override.protocol'] || stored['model.protocol'] || '').trim()
  } catch {
    // 读取设置失败时交由路由按默认后端回退
    return ''
  }
}

const runtime = await serve({
  name: 'model-router',
  version: '0.1.0',
  provides: { 'chat-model': '1.0.0' },
  optionalRequires: { settings: '^1.0.0' },
  methods: {
    attach: (payload, context) => registry.attach(payload, context.signal),
    backends: () => router.backends(),
    stream: async function* (payload, context) {
      const protocol = await resolveActiveProtocol()
      yield* router.stream(payload as ModelRequest, {
        signal: context.signal,
        ...(protocol.length > 0 ? { protocol } : {}),
      })
    },
    describe: async (_payload, context) => {
      const protocol = await resolveActiveProtocol()
      return router.describe({
        signal: context.signal,
        ...(protocol.length > 0 ? { protocol } : {}),
      })
    },
    discover: async (payload, context) => {
      const input = (payload ?? {}) as { baseUrl?: unknown; apiKey?: unknown; protocol?: unknown }
      const rawProtocol =
        typeof input.protocol === 'string' && input.protocol.trim().length > 0
          ? input.protocol.trim()
          : await resolveActiveProtocol()
      return router.discover(
        {
          baseUrl: String(input.baseUrl ?? ''),
          apiKey: String(input.apiKey ?? ''),
          ...(rawProtocol.length > 0 ? { protocol: rawProtocol } : {}),
        },
        context.signal,
      )
    },
  },
  onReady(readyRuntime) {
    activeRuntime = readyRuntime
  },
})
