import { spawnSync } from 'node:child_process'
import type { TerminalCopy } from './copy.ts'
import { UserFacingError } from './message.ts'

export interface ClipboardResult {
  readonly error?: Error
  readonly status: number | null
}

export type ClipboardRunner = (
  command: string,
  args: readonly string[],
  text: string,
) => ClipboardResult

export interface ClipboardOptions {
  readonly platform?: NodeJS.Platform
  readonly run?: ClipboardRunner
}

function candidates(platform: NodeJS.Platform): Array<{ command: string; args: string[] }> {
  if (platform === 'darwin') return [{ command: 'pbcopy', args: [] }]
  if (platform === 'win32') return [{ command: 'clip', args: [] }]
  return [
    { command: 'wl-copy', args: [] },
    { command: 'xclip', args: ['-selection', 'clipboard'] },
  ]
}

function defaultRun(command: string, args: readonly string[], text: string): ClipboardResult {
  const result = spawnSync(command, [...args], { input: text, timeout: 3000 })
  return {
    status: result.status,
    ...(result.error === undefined ? {} : { error: result.error }),
  }
}

export function copyToClipboard(
  text: string,
  copy: TerminalCopy,
  options: ClipboardOptions = {},
): void {
  const platform = options.platform ?? process.platform
  const run = options.run ?? defaultRun
  const failures: string[] = []
  for (const candidate of candidates(platform)) {
    const result = run(candidate.command, candidate.args, text)
    if (result.error === undefined && result.status === 0) return
    failures.push(
      result.error?.message ??
        copy.clipboard.exitCode(candidate.command, String(result.status ?? '?')),
    )
  }
  throw new UserFacingError(copy.clipboard.failed(failures.join(copy.common.clause)))
}
