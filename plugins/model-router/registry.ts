import type { Binding } from '../../sdk/src/index.ts'
import type { ModelBackend } from './types.ts'

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const PROTOCOL_ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/

interface Entry {
  readonly id: number
  readonly name: string
  readonly owner: string
  readonly backend: ModelBackend
  readonly close: () => void
}

export interface AttachedModelBackend {
  readonly backend: ModelBackend
  readonly close: () => void
}

export interface ModelBackendRegistry {
  attach(
    payload: unknown,
    signal?: AbortSignal,
  ): AsyncIterable<{ readonly registered: true; readonly name: string }>
  backends(): readonly ModelBackend[]
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${field} 必须是对象。下一步：检查模型后端登记参数`)
  }
  return value as Record<string, unknown>
}

function nonEmpty(value: unknown, field: string, max = 512): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new TypeError(`${field} 必须是非空字符串（不超过 ${max} 字符）。下一步：检查模型后端登记参数`)
  }
  return value
}

function identifier(value: unknown, field: string): string {
  const text = nonEmpty(value, field, 128)
  if (!ID.test(text)) {
    throw new TypeError(`${field} 只能包含字母、数字、点、冒号、下划线和连字符。下一步：更换合法的模型后端名称`)
  }
  return text
}

function protocolsOf(value: unknown, fallbackName: string): readonly string[] {
  if (value === undefined) return [fallbackName.toLowerCase()]
  if (!Array.isArray(value)) {
    throw new TypeError('protocols 必须是字符串数组。下一步：检查模型后端登记参数')
  }
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new TypeError('protocols 元素必须是字符串。下一步：检查模型后端登记参数')
    }
    const normalized = item.trim().toLowerCase()
    if (!PROTOCOL_ID.test(normalized)) {
      throw new TypeError(`protocols 包含非法标识 ${item}。下一步：只使用小写字母、数字、点、下划线和连字符`)
    }
    if (!seen.has(normalized)) {
      seen.add(normalized)
      result.push(normalized)
    }
  }
  return result.length > 0 ? result : [fallbackName.toLowerCase()]
}

function bindingOf(value: unknown): Binding {
  const raw = record(value, 'binding')
  return {
    address: nonEmpty(raw['address'], 'binding.address', 1024),
    token: nonEmpty(raw['token'], 'binding.token', 512),
  }
}

export function createModelBackendRegistry(
  makeBackend: (
    name: string,
    owner: string,
    protocols: readonly string[],
    binding: Binding,
  ) => AttachedModelBackend,
): ModelBackendRegistry {
  const entries = new Map<string, Entry>()
  let sequence = 0

  return {
    async *attach(payload: unknown, signal?: AbortSignal) {
      const raw = record(payload, 'attach')
      const name = identifier(raw['name'], 'name')
      const owner = identifier(raw['owner'], 'owner')
      const protocols = protocolsOf(raw['protocols'], name)
      const binding = bindingOf(raw['binding'])

      const existing = entries.get(name)
      if (existing !== undefined && existing.owner !== owner) {
        throw new Error(`模型后端 ${name} 已被 ${existing.owner} 占用。下一步：更换唯一的模型后端名称`)
      }
      if (existing !== undefined) {
        existing.close()
      }

      const id = ++sequence
      const attached = makeBackend(name, owner, protocols, binding)
      entries.set(name, { id, name, owner, backend: attached.backend, close: attached.close })

      try {
        yield { registered: true as const, name }
        if (signal?.aborted) return
        await new Promise<void>((resolve) => {
          signal?.addEventListener('abort', () => resolve(), { once: true })
        })
      } finally {
        if (entries.get(name)?.id === id) {
          entries.delete(name)
          attached.close()
        }
      }
    },

    backends() {
      return [...entries.values()]
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((entry) => entry.backend)
    },
  }
}
