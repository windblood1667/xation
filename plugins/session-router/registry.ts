import type { Binding } from '../../sdk/src/index.ts'
import type { Backend } from './types.ts'

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/

interface Entry {
  readonly id: number
  readonly name: string
  readonly owner: string
  readonly backend: Backend
  readonly close: () => void
}

export interface AttachedBackend {
  readonly backend: Backend
  readonly close: () => void
}

export interface BackendRegistry {
  attach(payload: unknown, signal?: AbortSignal): AsyncIterable<{ readonly registered: true; readonly name: string }>
  backends(): readonly Backend[]
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${field} 必须是对象。下一步：检查存储后端登记参数`)
  }
  return value as Record<string, unknown>
}

function nonEmpty(value: unknown, field: string, max = 512): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new TypeError(`${field} 必须是非空字符串（不超过 ${max} 字符）。下一步：检查存储后端登记参数`)
  }
  return value
}

function identifier(value: unknown, field: string): string {
  const text = nonEmpty(value, field, 128)
  if (!ID.test(text)) {
    throw new TypeError(`${field} 只能包含字母、数字、点、冒号、下划线和连字符。下一步：更换合法的存储名称`)
  }
  return text
}

function bindingOf(value: unknown): Binding {
  const raw = record(value, 'binding')
  return {
    address: nonEmpty(raw['address'], 'binding.address', 1024),
    token: nonEmpty(raw['token'], 'binding.token', 512),
  }
}

export function createBackendRegistry(
  makeBackend: (name: string, binding: Binding) => AttachedBackend,
): BackendRegistry {
  const entries = new Map<string, Entry>()
  let sequence = 0

  return {
    async *attach(payload: unknown, signal?: AbortSignal) {
      const raw = record(payload, 'attach')
      const name = identifier(raw['name'], 'name')
      const owner = identifier(raw['owner'], 'owner')
      const binding = bindingOf(raw['binding'])

      const existing = entries.get(name)
      if (existing !== undefined && existing.owner !== owner) {
        throw new Error(`存储后端 ${name} 已被 ${existing.owner} 占用。下一步：更换唯一的存储名称`)
      }
      if (existing !== undefined) {
        existing.close()
      }

      const id = ++sequence
      const attached = makeBackend(name, binding)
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
