import semver from 'semver'

import { ContractError } from './errors.ts'
import type { Disposable } from './types.ts'

interface Entry {
  readonly version: string
  readonly impl: unknown
}

export class Registry {
  private readonly entries = new Map<string, Entry>()

  provide(capability: string, version: string, impl: unknown): Disposable {
    if (this.entries.has(capability)) {
      throw new ContractError(capability, '已经被提供过；同一时间只允许一个实现')
    }

    this.entries.set(capability, { version, impl })

    let disposed = false
    return {
      dispose: () => {
        if (disposed) return
        disposed = true
        this.entries.delete(capability)
      },
    }
  }

  consume<T>(capability: string, range?: string): T {
    const entry = this.entries.get(capability)

    if (entry === undefined) {
      throw new ContractError(capability, '当前没有插件提供该能力')
    }

    if (range !== undefined && !semver.satisfies(entry.version, range)) {
      throw new ContractError(capability, `版本 ${entry.version} 不满足范围 ${range}`)
    }

    return entry.impl as T
  }
}
