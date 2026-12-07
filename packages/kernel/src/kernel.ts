import { ContractError, PluginFailure } from './errors.ts'
import { parseManifest } from './manifest.ts'
import { planOrder } from './plan.ts'
import { Registry } from './registry.ts'
import type {
  Disposable,
  Kernel,
  KernelContext,
  Logger,
  Plugin,
  PluginState,
} from './types.ts'

export interface KernelOptions {
  readonly logger?: Logger
  readonly activateTimeoutMs?: number
}

const silentLogger: Logger = { info: () => {}, warn: () => {}, error: () => {} }

function withTimeout(work: Promise<void>, milliseconds: number): Promise<void> {
  if (milliseconds <= 0) return work

  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${milliseconds} 毫秒内未完成`)), milliseconds)

    work.then(
      () => { clearTimeout(timer); resolve() },
      (error: unknown) => { clearTimeout(timer); reject(error) },
    )
  })
}

export function createKernel(options: KernelOptions = {}): Kernel {
  const logger = options.logger ?? silentLogger
  const activateTimeoutMs = options.activateTimeoutMs ?? 10_000
  const registry = new Registry()
  const states = new Map<string, PluginState>()
  const registrations = new Map<string, Disposable[]>()
  let activated: Plugin[] = []
  let booted = false

  function contextFor(plugin: Plugin): KernelContext {
    const manifest = plugin.manifest
    const owned: Disposable[] = []
    registrations.set(manifest.name, owned)

    return {
      provide(capability, impl) {
        const version = manifest.provides?.[capability]
        if (version === undefined) {
          throw new ContractError(capability, `插件 ${manifest.name} 没有在清单里声明该能力`)
        }
        const registration = registry.provide(capability, version, impl)
        owned.push(registration)
        return registration
      },
      consume<T>(capability: string, range?: string): T {
        return registry.consume<T>(capability, range ?? manifest.requires?.[capability])
      },
      log: logger,
    }
  }

  async function releaseRegistrations(pluginName: string): Promise<void> {
    for (const registration of registrations.get(pluginName) ?? []) {
      try {
        await registration.dispose()
      } catch (error) {
        logger.warn(`插件 ${pluginName} 撤销登记失败：${String(error)}`)
      }
    }
    registrations.delete(pluginName)
  }

  async function release(plugins: readonly Plugin[]): Promise<void> {
    for (const plugin of [...plugins].reverse()) {
      const name = plugin.manifest.name
      await releaseRegistrations(name)

      if (plugin.deactivate !== undefined) {
        try {
          await plugin.deactivate()
        } catch (error) {
          logger.warn(`插件 ${name} 停用失败：${String(error)}`)
        }
      }

      states.set(name, 'stopped')
    }
  }

  return {
    async boot(plugins) {
      if (booted) {
        throw new ContractError('kernel', '已经启动过，不能重复启动')
      }

      for (const plugin of plugins) {
        parseManifest(plugin.manifest)
        states.set(plugin.manifest.name, 'pending')
      }

      const ordered = planOrder(plugins)

      for (const plugin of ordered) {
        const name = plugin.manifest.name

        try {
          const context = contextFor(plugin)
          await withTimeout(Promise.resolve(plugin.activate(context)), activateTimeoutMs)
          states.set(name, 'active')
          activated.push(plugin)
        } catch (cause) {
          states.set(name, 'failed')
          await releaseRegistrations(name)
          await release(activated)
          activated = []
          throw new PluginFailure(name, cause)
        }
      }

      booted = true
    },

    async shutdown() {
      await release(activated)
      activated = []
      booted = false
    },

    stateOf(pluginName) {
      return states.get(pluginName) ?? 'pending'
    },
  }
}
