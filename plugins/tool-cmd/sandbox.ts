import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'

export type SandboxMode = 'off' | 'preferred' | 'require'

export interface SandboxPlan {
  readonly program: string
  readonly args: readonly string[]
  readonly sandboxed: boolean
  readonly note: string
}

export interface SandboxCapabilities {
  readonly platform: NodeJS.Platform
  readonly mode: SandboxMode
  readonly backend: 'sandbox-exec' | 'bwrap' | 'xation-win-sandbox' | 'none'
  readonly sandboxed: boolean
  readonly writeIsolated: boolean
  readonly networkBlocked: boolean
  readonly processTreeIsolated: boolean
  readonly summary: string
}

export class SandboxUnavailableError extends Error {
  constructor(reason: string) {
    super(`${reason}`)
    this.name = 'SandboxUnavailableError'
  }
}

export function sandboxMode(environment: NodeJS.ProcessEnv = process.env): SandboxMode {
  const value = environment['XATION_SANDBOX']
  return value === 'off' || value === 'require' ? value : 'preferred'
}

export function winSandboxCandidates(environment: NodeJS.ProcessEnv = process.env): string[] {
  const candidates: string[] = []
  const override = environment['XATION_WIN_SANDBOX']?.trim()
  if (override !== undefined && override.length > 0) candidates.push(override)
  candidates.push(path.join(xationHome(), 'runtime', 'xation-win-sandbox.exe'))
  candidates.push(path.join(path.dirname(process.execPath), 'xation-win-sandbox.exe'))
  return candidates
}

export function findWinSandbox(
  exists: (file: string) => boolean = (file) => fs.existsSync(file),
  environment: NodeJS.ProcessEnv = process.env,
): string | null {
  for (const candidate of winSandboxCandidates(environment)) {
    if (exists(candidate)) return candidate
  }
  return null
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

export function describeSandbox(
  platform: NodeJS.Platform,
  mode: SandboxMode = sandboxMode(),
  exists: (file: string) => boolean = (file) => fs.existsSync(file),
  environment: NodeJS.ProcessEnv = process.env,
): SandboxCapabilities {
  if (mode === 'off') {
    return {
      platform,
      mode,
      backend: 'none',
      sandboxed: false,
      writeIsolated: false,
      networkBlocked: false,
      processTreeIsolated: false,
      summary: '沙箱已关闭（无写入/网络/进程树隔离）',
    }
  }

  if (platform === 'darwin' && exists('/usr/bin/sandbox-exec')) {
    return {
      platform,
      mode,
      backend: 'sandbox-exec',
      sandboxed: true,
      writeIsolated: true,
      networkBlocked: true,
      processTreeIsolated: true,
      summary: 'sandbox-exec：写入隔离=是 · 网络阻断=是 · 进程树=是',
    }
  }

  if (platform === 'linux' && exists('/usr/bin/bwrap')) {
    return {
      platform,
      mode,
      backend: 'bwrap',
      sandboxed: true,
      writeIsolated: true,
      networkBlocked: true,
      processTreeIsolated: true,
      summary: 'bubblewrap：写入隔离=是 · 网络阻断=是 · 进程树=是',
    }
  }

  if (platform === 'win32' && findWinSandbox(exists, environment) !== null) {
    return {
      platform,
      mode,
      backend: 'xation-win-sandbox',
      sandboxed: true,
      writeIsolated: true,
      networkBlocked: true,
      processTreeIsolated: true,
      summary: 'xation-win-sandbox（AppContainer）：写入隔离=是 · 网络阻断=是 · 进程树=是',
    }
  }

  return {
    platform,
    mode,
    backend: 'none',
    sandboxed: false,
    writeIsolated: false,
    networkBlocked: false,
    processTreeIsolated: false,
    summary: `${platform} 上没有可用沙箱工具（${mode === 'require' ? 'require 模式将拒绝执行' : '降级为直接执行'}）`,
  }
}

export function buildSandbox(
  platform: NodeJS.Platform,
  command: string,
  args: readonly string[],
  workspace: string,
  mode: SandboxMode = sandboxMode(),
  exists: (file: string) => boolean = (file) => fs.existsSync(file),
  environment: NodeJS.ProcessEnv = process.env,
): SandboxPlan {
  if (mode === 'off') {
    return { program: command, args: [...args], sandboxed: false, note: '沙箱已关闭' }
  }

  if (platform === 'darwin' && exists('/usr/bin/sandbox-exec')) {
    return {
      program: '/usr/bin/sandbox-exec',
      args: ['-p', macProfile(workspace), command, ...args],
      sandboxed: true,
      note: 'sandbox-exec：只允许写工作目录、禁网',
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

  if (platform === 'win32') {
    const helper = findWinSandbox(exists, environment)
    if (helper !== null) {
      return {
        program: helper,
        args: ['--workspace', workspace, '--', command, ...args],
        sandboxed: true,
        note: 'xation-win-sandbox（AppContainer）：工作目录写隔离 + 内核级网络阻断 + 进程树约束',
      }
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
