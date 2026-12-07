function describeCause(cause: unknown): string {
  if (cause instanceof Error) return String(cause)
  if (typeof cause === 'string') return cause
  return '未知原因'
}

function compose(subject: string, what: string, next: string): string {
  return `${subject}：${what}。下一步：${next}`
}

export abstract class KernelError extends Error {
  abstract readonly code: string

  constructor(text: string, options?: ErrorOptions) {
    super(text, options)
    this.name = new.target.name
  }
}

export class ManifestError extends KernelError {
  readonly code = 'MANIFEST_ERROR'
  readonly field: string

  constructor(field: string, what: string) {
    super(compose(`清单字段 ${field}`, what, '检查插件清单里的该字段'))
    this.field = field
  }
}

export class DependencyError extends KernelError {
  readonly code = 'DEPENDENCY_ERROR'
  readonly plugin: string
  readonly capability: string

  constructor(plugin: string, capability: string, what: string) {
    super(compose(`插件 ${plugin} 依赖 ${capability}`, what, '检查提供者是否已安装且版本范围匹配'))
    this.plugin = plugin
    this.capability = capability
  }
}

export class ContractError extends KernelError {
  readonly code = 'CONTRACT_ERROR'
  readonly capability: string

  constructor(capability: string, what: string) {
    super(compose(`能力 ${capability}`, what, '检查能力名与版本范围'))
    this.capability = capability
  }
}

export class PluginFailure extends KernelError {
  readonly code = 'PLUGIN_FAILURE'
  readonly plugin: string

  constructor(plugin: string, cause: unknown) {
    super(compose(`插件 ${plugin}`, `激活失败：${describeCause(cause)}`, '按上面的原因修复插件后重试'), {
      cause,
    })
    this.plugin = plugin
  }
}
