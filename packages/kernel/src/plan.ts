import semver from 'semver'

import { DependencyError } from './errors.ts'
import type { Plugin } from './types.ts'

function capabilitiesOf(plugin: Plugin, field: 'provides' | 'requires'): readonly string[] {
  return Object.keys(plugin.manifest[field] ?? {})
}

export function planOrder(plugins: readonly Plugin[]): readonly Plugin[] {
  const providers = new Map<string, Plugin>()

  for (const plugin of plugins) {
    for (const capability of capabilitiesOf(plugin, 'provides')) {
      const existing = providers.get(capability)
      if (existing !== undefined) {
        throw new DependencyError(
          plugin.manifest.name,
          capability,
          `被重复提供，已由 ${existing.manifest.name} 提供`,
        )
      }
      providers.set(capability, plugin)
    }
  }

  const position = new Map<Plugin, number>()
  plugins.forEach((plugin, index) => position.set(plugin, index))

  const indegree = new Map<Plugin, number>()
  const dependents = new Map<Plugin, Plugin[]>()
  for (const plugin of plugins) {
    indegree.set(plugin, 0)
    dependents.set(plugin, [])
  }

  for (const plugin of plugins) {
    for (const capability of capabilitiesOf(plugin, 'requires')) {
      const provider = providers.get(capability)
      if (provider === undefined) {
        throw new DependencyError(plugin.manifest.name, capability, '没有插件提供该能力')
      }
      if (provider === plugin) {
        throw new DependencyError(plugin.manifest.name, capability, '不能依赖自己提供的能力')
      }

      const required = plugin.manifest.requires?.[capability]
      const provided = provider.manifest.provides?.[capability]
      if (
        required !== undefined &&
        provided !== undefined &&
        !semver.satisfies(provided, required)
      ) {
        throw new DependencyError(
          plugin.manifest.name,
          capability,
          `要求 ${required}，但 ${provider.manifest.name} 提供的是 ${provided}`,
        )
      }

      indegree.set(plugin, (indegree.get(plugin) ?? 0) + 1)
      dependents.get(provider)?.push(plugin)
    }
  }

  const ready = plugins.filter((plugin) => (indegree.get(plugin) ?? 0) === 0)
  const ordered: Plugin[] = []

  while (ready.length > 0) {
    ready.sort((left, right) => (position.get(left) ?? 0) - (position.get(right) ?? 0))
    const next = ready.shift()
    if (next === undefined) break

    ordered.push(next)

    for (const dependent of dependents.get(next) ?? []) {
      const remaining = (indegree.get(dependent) ?? 0) - 1
      indegree.set(dependent, remaining)
      if (remaining === 0) ready.push(dependent)
    }
  }

  if (ordered.length !== plugins.length) {
    const remaining = plugins
      .filter((plugin) => !ordered.includes(plugin))
      .map((plugin) => plugin.manifest.name)

    throw new DependencyError(
      remaining.join('、'),
      '存在循环依赖，无法确定启动顺序',
      `涉及的插件：${remaining.join('、')}`,
    )
  }

  return ordered
}
