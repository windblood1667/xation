export interface Manifest {
  readonly name: string
  readonly version: string
  readonly provides?: Readonly<Record<string, string>>
  readonly requires?: Readonly<Record<string, string>>
}

export interface Disposable {
  dispose(): void | Promise<void>
}

export interface Logger {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
}

export interface KernelContext {
  provide(capability: string, impl: unknown): Disposable
  consume<T>(capability: string, range?: string): T
  readonly log: Logger
}

export interface Plugin {
  readonly manifest: Manifest
  activate(ctx: KernelContext): void | Promise<void>
  deactivate?(): void | Promise<void>
}

export type PluginState = 'pending' | 'active' | 'failed' | 'stopped'

export interface Kernel {
  boot(plugins: readonly Plugin[]): Promise<void>
  shutdown(): Promise<void>
  stateOf(pluginName: string): PluginState
}
