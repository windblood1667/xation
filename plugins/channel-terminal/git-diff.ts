import { spawnSync } from 'node:child_process'

export interface GitCommandResult {
  readonly status: number | null
  readonly stdout: string
  readonly stderr: string
  readonly error?: Error
}

export type GitRunner = (args: readonly string[], cwd: string) => GitCommandResult

export interface GitDiffOutput {
  readonly status: string
  readonly stat: string
  readonly patch: string
  readonly hasChanges: boolean
}

export class GitDiffError extends Error {
  constructor(detail: string) {
    super(detail)
    this.name = 'GitDiffError'
  }
}

export function defaultGitRunner(args: readonly string[], cwd: string): GitCommandResult {
  const result = spawnSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    ...(result.error === undefined ? {} : { error: result.error }),
  }
}

function joinParts(parts: readonly string[]): string {
  return parts
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join('\n\n')
}

function checked(
  run: GitRunner,
  args: readonly string[],
  cwd: string,
): GitCommandResult {
  const result = run(args, cwd)
  if (result.error !== undefined) throw new GitDiffError(result.error.message)
  if (result.status !== 0) {
    throw new GitDiffError((result.stderr || result.stdout || `exit ${result.status ?? '?'}`).trim())
  }
  return result
}

export function collectGitDiff(
  cwd: string,
  options: { readonly statOnly?: boolean; readonly run?: GitRunner } = {},
): GitDiffOutput {
  const run = options.run ?? defaultGitRunner
  const status = checked(run, ['status', '--short'], cwd).stdout.trim()
  const stat = joinParts([
    checked(run, ['diff', '--stat'], cwd).stdout,
    checked(run, ['diff', '--cached', '--stat'], cwd).stdout,
  ])
  const patch = options.statOnly === true
    ? ''
    : joinParts([
        checked(run, ['diff', '--no-color'], cwd).stdout,
        checked(run, ['diff', '--cached', '--no-color'], cwd).stdout,
      ])
  return {
    status,
    stat,
    patch,
    hasChanges: status.length > 0 || stat.length > 0 || patch.length > 0,
  }
}
