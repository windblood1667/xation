import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Client } from '../../sdk/src/index.ts'
import { isTrusted } from './trust.ts'
import { messageOf } from './message.ts'

interface WorkspaceSwitch {
  readonly ok: boolean
  readonly message: string
  readonly workspace?: string
}

function expandHome(target: string): string {
  if (target === '~') return os.homedir()
  if (target.startsWith('~/') || target.startsWith('~\\')) {
    return path.join(os.homedir(), target.slice(2))
  }
  return target
}

export function createWorkspaceSwitch(loop: Client, tools: Client, policy: Client, jobs: Client) {
  const clients = [
    ['循环', loop],
    ['工具', tools],
    ['策略', policy],
    ['任务', jobs],
  ] as const

  return async function switchWorkspace(target: string): Promise<WorkspaceSwitch> {
    const previous = process.env['XATION_WORKSPACE'] ?? process.cwd()
    const resolved = path.resolve(previous, expandHome(target))
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      return {
        ok: false,
        message: `目录不存在：${resolved}；/cd 到一个已存在的目录`,
      }
    }

    const real = fs.realpathSync(resolved)
    const results = await Promise.allSettled(
      clients.map(([, client]) => client.call('setWorkspace', { path: real })),
    )
    const failed = results.flatMap((result, index) => {
      if (result.status === 'fulfilled') return []
      const name = clients[index]?.[0] ?? '未知'
      return [`${name}：${messageOf(result.reason)}`]
    })

    if (failed.length > 0) {
      await Promise.allSettled(
        clients.map(([, client]) => client.call('setWorkspace', { path: previous })),
      )
      return {
        ok: false,
        message: `工作区切换失败：${failed.join('；')}。已尝试回到 ${previous}`,
      }
    }

    const warnings: string[] = []
    const toolResult = results[1]
    if (toolResult?.status === 'fulfilled') {
      const value = toolResult.value as { warnings?: unknown }
      if (Array.isArray(value.warnings)) {
        warnings.push(...value.warnings.filter((item): item is string => typeof item === 'string'))
      }
    }

    try {
      process.chdir(real)
    } catch (error) {
      await Promise.allSettled(
        clients.map(([, client]) => client.call('setWorkspace', { path: previous })),
      )
      return {
        ok: false,
        message: `无法进入 ${real}：${messageOf(error)}。已尝试回到 ${previous}`,
      }
    }

    process.env['XATION_WORKSPACE'] = real
    return {
      ok: true,
      message: `工作区已切换到 ${real}（会话不变${isTrusted(real) ? '' : '；新目录未信任，写入前会询问'}）${
        warnings.length > 0 ? `\n工具提醒：${warnings.join('；')}` : ''
      }`,
      workspace: real,
    }
  }
}
