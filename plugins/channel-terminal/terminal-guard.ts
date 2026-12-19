export interface CrashGuardSource {
  on(event: 'exit', listener: () => void): unknown
  on(event: 'uncaughtException', listener: (error: unknown) => void): unknown
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown
}

export function installTerminalGuard(
  source: CrashGuardSource,
  restore: () => void,
  crash: (reason: unknown) => void,
): void {
  let restored = false
  let handled = false
  const restoreOnce = (): void => {
    if (restored) return
    restored = true
    restore()
  }
  const crashOnce = (reason: unknown): void => {
    if (handled) return
    handled = true
    restoreOnce()
    crash(reason)
  }
  source.on('exit', restoreOnce)
  source.on('uncaughtException', crashOnce)
  source.on('unhandledRejection', crashOnce)
}
