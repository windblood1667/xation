import { serve } from '../../sdk/src/index.ts'
import type { Client, Runtime } from '../../sdk/src/index.ts'
import type { ModelChunk, ModelRequest } from './contracts/chat-model/types.ts'
import { createModelBackendRegistry } from './registry.ts'
import type { AttachedModelBackend } from './registry.ts'
import { resolveRequestTarget } from './profiles.ts'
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

const registry = createModelBackendRegistry((name, owner, protocols, binding) => {
  if (activeRuntime === undefined) {
    throw new Error('模型路由运行时尚未就绪')
  }
  return clientBackend(name, owner, protocols, activeRuntime.peer(`model-${name}`, binding))
})
const router = createModelRouter(() => registry.backends())

async function readSettings(): Promise<Record<string, string>> {
  const rt = activeRuntime
  if (rt === undefined || !rt.has('settings-file')) return {}
  try {
    if (!(await rt.available('settings-file'))) return {}
    return (await rt.client('settings-file').call('all', {})) as Record<string, string>
  } catch {
    // 读取设置失败时交由路由按默认后端回退
    return {}
  }
}

function activeProtocolFrom(stored: Readonly<Record<string, string>>): string {
  const pinned = (process.env['XATION_MODEL_PROTOCOL'] ?? '').trim()
  if (pinned.length > 0) return pinned
  return (stored['model.override.protocol'] || stored['model.protocol'] || '').trim()
}

await serve({
  name: 'model-router',
  version: '0.1.0',
  optionalRequires: { 'settings-file': '^0.0.1' },
  methods: {
    attach: (payload, context) => registry.attach(payload, context.signal),
    backends: () => router.backends(),
    stream: async function* (payload, context) {
      const stored = await readSettings()
      const resolved = resolveRequestTarget(payload as ModelRequest, stored)
      const protocol = resolved.protocol ?? activeProtocolFrom(stored)
      yield* router.stream(resolved.request, {
        signal: context.signal,
        ...(protocol.length > 0 ? { protocol } : {}),
      })
    },
    describe: async (_payload, context) => {
      const protocol = activeProtocolFrom(await readSettings())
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
          : activeProtocolFrom(await readSettings())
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
