import type { Client } from '../../sdk/src/index.ts'
import { parseMarketLanguage } from './copy.ts'
import type { MarketLanguage } from './copy.ts'
import { installGit, installLocal, listInstalled, pluginsRoot, removePlugin, trustFile } from './marketplace.ts'
import type { InstalledPlugin } from './marketplace.ts'

export interface DependentInfo {
  readonly plugin: string
  readonly capability: string
  readonly optional?: boolean
}

export interface MarketServiceOptions {
  readonly host: Client
  readonly root?: string
  readonly trust?: string
}

export interface InstallResponse {
  readonly name: string
  readonly path: string
  readonly loaded: boolean
  readonly loadError?: string
}

export interface ReloadResponse {
  readonly name: string
  readonly dependents: readonly DependentInfo[]
}

export type RemoveResponse =
  | { readonly status: 'blocked'; readonly dependents: readonly DependentInfo[] }
  | { readonly status: 'removed' }
  | { readonly status: 'removed-running' }

export interface MarketService {
  list(): InstalledPlugin[]
  dependents(name: string): Promise<DependentInfo[]>
  install(input: { source: string; trust: boolean; language?: MarketLanguage }): Promise<InstallResponse>
  reload(name: string): Promise<ReloadResponse>
  remove(input: {
    name: string
    trust: boolean
    force?: boolean
    language?: MarketLanguage
  }): Promise<RemoveResponse>
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function normalizeDependents(value: unknown): DependentInfo[] {
  const raw = (value as { readonly dependents?: unknown } | null)?.dependents
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry) => {
    if (entry === null || typeof entry !== 'object') return []
    const item = entry as { plugin?: unknown; capability?: unknown; optional?: unknown }
    if (typeof item.plugin !== 'string' || typeof item.capability !== 'string') return []
    return [
      {
        plugin: item.plugin,
        capability: item.capability,
        ...(item.optional === true ? { optional: true } : {}),
      },
    ]
  })
}

export function createMarketService(options: MarketServiceOptions): MarketService {
  const root = () => options.root ?? pluginsRoot()
  const trust = () => options.trust ?? trustFile()

  async function dependents(name: string): Promise<DependentInfo[]> {
    try {
      const result = await options.host.call('dependents', { name })
      return normalizeDependents(result)
    } catch {
      // 宿主旧版本或查询失败时视为无依赖，实际卸载仍由宿主校验
      return []
    }
  }

  return {
    list: () => listInstalled(root()),

    dependents,

    async install(input) {
      const language = parseMarketLanguage(input.language)
      const remote = /^(https?:\/\/|git@|ssh:\/\/)/.test(input.source)
      const result = remote
        ? installGit(input.source, input.trust, root(), trust(), language)
        : installLocal(input.source, input.trust, root(), trust(), language)
      try {
        await options.host.call('load', { name: result.name })
        return { name: result.name, path: result.path, loaded: true }
      } catch (error) {
        return {
          name: result.name,
          path: result.path,
          loaded: false,
          loadError: errorText(error),
        }
      }
    },

    async reload(name) {
      const deps = await dependents(name)
      await options.host.call('reload', { name })
      return { name, dependents: deps }
    },

    async remove(input) {
      const language = parseMarketLanguage(input.language)
      const force = input.force === true
      const deps = await dependents(input.name)
      if (deps.length > 0 && !force) {
        return { status: 'blocked', dependents: deps }
      }

      try {
        await options.host.call('unload', { name: input.name, force })
      } catch (error) {
        const message = errorText(error)
        if (!message.includes('没有在运行') && !message.includes('无法卸载')) {
          throw error
        }
      }

      const removed = removePlugin(input.name, input.trust, root(), language)
      return { status: removed ? 'removed' : 'removed-running' }
    },
  }
}
