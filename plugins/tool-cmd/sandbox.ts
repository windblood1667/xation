import fs from 'node:fs'

export type SandboxMode = 'off' | 'preferred' | 'require'

export interface SandboxPlan {
  readonly program: string
  readonly args: readonly string[]
  readonly sandboxed: boolean
  readonly note: string
}

export class SandboxUnavailableError extends Error {
  constructor(reason: string) {
    super(`${reason}。下一步：安装对应沙箱工具，或用 XATION_SANDBOX=off 显式关闭`)
    this.name = 'SandboxUnavailableError'
  }
}

export function sandboxMode(environment: NodeJS.ProcessEnv = process.env): SandboxMode {
  const value = environment['XATION_SANDBOX']
  return value === 'off' || value === 'require' ? value : 'preferred'
}

function escapeProfile(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

export function macProfile(workspace: string): string {
  const root = escapeProfile(workspace)
  return [
    '(version 1)',
    '(allow default)',
    '(deny network*)',
    '(deny file-write*)',
    `(allow file-write* (subpath "${root}") (literal "/dev/null"))`,
  ].join('\n')
}

export function buildSandbox(
  platform: NodeJS.Platform,
  command: string,
  args: readonly string[],
  workspace: string,
  mode: SandboxMode = sandboxMode(),
  exists: (file: string) => boolean = (file) => fs.existsSync(file),
): SandboxPlan {
  if (mode === 'off') {
    return { program: command, args: [...args], sandboxed: false, note: '沙箱已关闭' }
  }

  if (platform === 'darwin' && exists('/usr/bin/sandbox-exec')) {
    return {
      program: '/usr/bin/sandbox-exec',
      args: ['-p', macProfile(workspace), command, ...args],
      sandboxed: true,
      note: 'sandbox-exec：只允许写工作目录',
    }
  }

  if (platform === 'linux' && exists('/usr/bin/bwrap')) {
    return {
      program: '/usr/bin/bwrap',
      args: [
        '--ro-bind',
        '/',
        '/',
        '--bind',
        workspace,
        workspace,
        '--chdir',
        workspace,
        '--unshare-net',
        '--dev',
        '/dev',
        '--proc',
        '/proc',
        command,
        ...args,
      ],
      sandboxed: true,
      note: 'bubblewrap：只读根文件系统、可写工作目录、无网络',
    }
  }

  if (mode === 'require') {
    throw new SandboxUnavailableError(`${platform} 上找不到可用的沙箱工具`)
  }

  return {
    program: command,
    args: [...args],
    sandboxed: false,
    note: `${platform} 上没有可用沙箱工具，自动模式降级为直接执行`,
  }
}
