import type { Binding, Client } from '../../sdk/src/index.ts'

const OWNER_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const COMMAND_ID = /^\/[a-z][a-z0-9_-]{0,63}$/

interface Entry {
  readonly id: number
  readonly owner: string
  readonly commands: readonly string[]
  readonly client: Client
  readonly close: () => void
}

export interface AttachedCommandProvider {
  readonly client: Client
  readonly close: () => void
}

export interface CommandProviderRegistry {
  attach(
    payload: unknown,
    signal?: AbortSignal,
  ): AsyncIterable<{
    readonly registered: true
    readonly owner: string
    readonly commands: readonly string[]
  }>
  find(command: string): Client | undefined
  list(): Array<{ readonly command: string; readonly owner: string }>
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${field} 必须是对象`)
  }
  return value as Record<string, unknown>
}

function nonEmpty(value: unknown, field: string, max = 512): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new TypeError(`${field} 必须是非空字符串（不超过 ${max} 字符）`)
  }
  return value
}

function bindingOf(value: unknown): Binding {
  const raw = record(value, 'binding')
  return {
    address: nonEmpty(raw['address'], 'binding.address', 1024),
    token: nonEmpty(raw['token'], 'binding.token', 512),
  }
}

function commandsOf(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError('commands 必须是非空数组')
  }
  const unique = new Set<string>()
  for (const item of value) {
    const normalized = nonEmpty(item, 'commands[]', 65).toLowerCase()
    if (!COMMAND_ID.test(normalized)) {
      throw new TypeError(`非法命令名：${normalized}`)
    }
    unique.add(normalized)
  }
  return [...unique].sort()
}

export function createCommandRegistry(
  makeClient: (owner: string, binding: Binding) => AttachedCommandProvider,
): CommandProviderRegistry {
  const entries = new Map<string, Entry>()
  const byCommand = new Map<string, Entry>()
  let sequence = 0

  function unregister(entry: Entry): void {
    entries.delete(entry.owner)
    for (const command of entry.commands) {
      if (byCommand.get(command)?.id === entry.id) {
        byCommand.delete(command)
      }
    }
    entry.close()
  }

  return {
    async *attach(payload: unknown, signal?: AbortSignal) {
      const raw = record(payload, 'attach')
      const owner = nonEmpty(raw['owner'], 'owner', 128)
      if (!OWNER_ID.test(owner)) {
        throw new TypeError('owner 只能包含字母、数字、点、冒号、下划线和连字符')
      }
      const commands = commandsOf(raw['commands'])
      const binding = bindingOf(raw['binding'])

      for (const command of commands) {
        const existing = byCommand.get(command)
        if (existing !== undefined && existing.owner !== owner) {
          throw new Error(`命令 ${command} 已被 ${existing.owner} 占用`)
        }
      }

      const previous = entries.get(owner)
      if (previous !== undefined) {
        unregister(previous)
      }

      const id = ++sequence
      const attached = makeClient(owner, binding)
      const entry: Entry = { id, owner, commands, client: attached.client, close: attached.close }
      entries.set(owner, entry)
      for (const command of commands) {
        byCommand.set(command, entry)
      }

      try {
        yield { registered: true as const, owner, commands }
        if (signal?.aborted) return
        await new Promise<void>((resolve) => {
          signal?.addEventListener('abort', () => resolve(), { once: true })
        })
      } finally {
        if (entries.get(owner)?.id === id) {
          unregister(entry)
        }
      }
    },

    find(command: string) {
      return byCommand.get(command.toLowerCase())?.client
    },

    list() {
      return [...byCommand.entries()]
        .map(([command, entry]) => ({ command, owner: entry.owner }))
        .sort((left, right) => left.command.localeCompare(right.command))
    },
  }
}
