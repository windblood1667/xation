import type { MarketLanguage } from './copy.ts'
import type { MarketService } from './service.ts'

export interface MarketCommandRequest {
  readonly text?: unknown
  readonly language?: unknown
  readonly forceDanger?: unknown
}

export interface MarketCommandResult {
  readonly handled: boolean
  readonly output: string
  readonly marketBlocked?: {
    readonly name: string
    readonly dependents: readonly unknown[]
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function marketCopy(language: MarketLanguage) {
  if (language === 'zh-CN') {
    return {
      sep: '、',
      none: '没有已安装插件',
      installUsage: '用法：/market install <路径|git地址> --trust',
      installed: (name: string) => `已安装并加载 ${name}`,
      installedLoadFailed: (name: string, error: string) => `已安装 ${name}，但热加载失败：${error}`,
      reloadUsage: '用法：/market reload <名字>',
      reloaded: (name: string) => `已热重载 ${name}`,
      reloadedDependents: (name: string, count: number) => `已热重载 ${name}；${count} 个消费者将在下次调用时重连`,
      reloadFailed: (name: string, error: string) => `重载 ${name} 失败：${error}`,
      removeUsage: '用法：/market remove <名字> --trust [--force]',
      removeTrust: '删除插件需要 --trust',
      removeBlocked: (name: string, deps: string) => `${name} 仍被以下插件使用：${deps}。加 --force 强制删除`,
      removed: (name: string) => `已删除 ${name}`,
      removedRunning: (name: string) => `已卸载 ${name}（磁盘目录不存在）`,
      removeFailed: (name: string, error: string) => `删除 ${name} 失败：${error}`,
      unknown: (action: string) => `未知的 /market 操作：${action}`,
    }
  }
  return {
    sep: ', ',
    none: 'No installed plugins',
    installUsage: 'Usage: /market install <path|git-url> --trust',
    installed: (name: string) => `Installed and loaded ${name}`,
    installedLoadFailed: (name: string, error: string) => `Installed ${name}, but hot-load failed: ${error}`,
    reloadUsage: 'Usage: /market reload <name>',
    reloaded: (name: string) => `Hot-reloaded ${name}`,
    reloadedDependents: (name: string, count: number) => `Hot-reloaded ${name}; ${count} consumer(s) will reconnect on next call`,
    reloadFailed: (name: string, error: string) => `Reload failed for ${name}: ${error}`,
    removeUsage: 'Usage: /market remove <name> --trust [--force]',
    removeTrust: 'Removing a plugin requires --trust',
    removeBlocked: (name: string, deps: string) => `${name} is still used by: ${deps}. Add --force to remove it`,
    removed: (name: string) => `Removed ${name}`,
    removedRunning: (name: string) => `Unloaded ${name} (directory not on disk)`,
    removeFailed: (name: string, error: string) => `Remove failed for ${name}: ${error}`,
    unknown: (action: string) => `Unknown /market action: ${action}`,
  }
}

export async function executeMarketCommand(
  service: MarketService,
  input: MarketCommandRequest,
): Promise<MarketCommandResult> {
  const text = String(input.text ?? '').trim()
  const command = text.split(/\s+/)[0] ?? ''
  if (command !== '/market') return { handled: false, output: '' }
  const rest = text.slice(command.length).trim()
  const language: MarketLanguage = input.language === 'zh-CN' ? 'zh-CN' : 'en'
  const copy = marketCopy(language)
  const forceDanger = input.forceDanger === true

  const action = rest.split(/\s+/)[0] ?? 'list'
  const remainder = rest.slice(action.length).trim()
  if (rest.length === 0 || action === 'list') {
    const installed = service.list()
    return {
      handled: true,
      output:
        installed.length === 0
          ? copy.none
          : installed.map((p) => `${p.name}@${p.version}`).join('\n'),
    }
  }
  if (action === 'install') {
    const trust = /\s--trust$/.test(remainder)
    const source = remainder.replace(/\s--trust$/, '').trim()
    if (source.length === 0) return { handled: true, output: copy.installUsage }
    try {
      const res = await service.install({ source, trust, language })
      return {
        handled: true,
        output: res.loaded
          ? copy.installed(res.name)
          : copy.installedLoadFailed(res.name, res.loadError ?? ''),
      }
    } catch (error) {
      return { handled: true, output: errorText(error) }
    }
  }
  if (action === 'reload') {
    if (remainder.length === 0) return { handled: true, output: copy.reloadUsage }
    try {
      const res = await service.reload(remainder)
      return {
        handled: true,
        output:
          res.dependents.length === 0
            ? copy.reloaded(res.name)
            : copy.reloadedDependents(res.name, res.dependents.length),
      }
    } catch (error) {
      return { handled: true, output: copy.reloadFailed(remainder, errorText(error)) }
    }
  }
  if (action === 'remove') {
    const force = /\s--force$/.test(remainder)
    const stripped = remainder.replace(/\s--force$/, '')
    const trust = /\s--trust$/.test(stripped)
    const name = stripped.replace(/\s--trust$/, '').trim()
    if (name.length === 0) return { handled: true, output: copy.removeUsage }
    if (!trust) return { handled: true, output: copy.removeTrust }
    try {
      const res = await service.remove({
        name,
        trust,
        force: force || forceDanger,
        language,
      })
      if (res.status === 'blocked') {
        const depsList = res.dependents
        return {
          handled: true,
          marketBlocked: { name, dependents: depsList },
          output: copy.removeBlocked(
            name,
            depsList
              .map((d) => `${d.plugin}${d.optional ? (language === 'zh-CN' ? '（可选）' : ' (optional)') : ''}`)
              .join(copy.sep),
          ),
        }
      }
      return {
        handled: true,
        output: res.status === 'removed' ? copy.removed(name) : copy.removedRunning(name),
      }
    } catch (error) {
      return { handled: true, output: copy.removeFailed(name, errorText(error)) }
    }
  }
  return { handled: true, output: copy.unknown(action) }
}
