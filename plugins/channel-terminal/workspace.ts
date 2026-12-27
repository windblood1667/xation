import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Client } from '../../sdk/src/index.ts'
import type { TuiLanguage } from '../../tui/src/index.ts'
import { isTrusted } from './trust.ts'
import { messageOf } from './message.ts'
import { terminalCopy } from './copy.ts'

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

export function createWorkspaceSwitch(
  loop: Client,
  tools: Client,
  policy: Client,
  jobs: Client,
  modeClient?: Client,
) {
  const clients: ReadonlyArray<readonly [string, Client]> = [
    ['loop', loop],
    ['tools', tools],
    ['policy', policy],
    ['jobs', jobs],
    ...(modeClient === undefined ? [] : [['mode', modeClient] as const]),
  ]

  return async function switchWorkspace(
    target: string,
    language: TuiLanguage = 'en',
  ): Promise<WorkspaceSwitch> {
    const copy = terminalCopy(language)
    const clientLabel = (key: string): string => {
      if (key === 'loop') return copy.workspace.loop
      if (key === 'tools') return copy.workspace.tools
      if (key === 'policy') return copy.workspace.policy
      if (key === 'jobs') return copy.workspace.jobs
      if (key === 'mode') return 'mode'
      return copy.common.unknown
    }
    const previous = process.env['XATION_WORKSPACE'] ?? process.cwd()
    const resolved = path.resolve(previous, expandHome(target))
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      return {
        ok: false,
        message: copy.workspace.missingDirectory(resolved),
      }
    }

    const real = fs.realpathSync(resolved)
    const results = await Promise.allSettled(
      clients.map(([, client]) => client.call('setWorkspace', { path: real })),
    )
    const failed = results.flatMap((result, index) => {
      if (result.status === 'fulfilled') return []
      const entry = clients[index]
      const name = entry === undefined ? copy.common.unknown : clientLabel(entry[0])
      return [`${name}${copy.common.labelSeparator}${messageOf(result.reason)}`]
    })

    if (failed.length > 0) {
      await Promise.allSettled(
        clients.map(([, client]) => client.call('setWorkspace', { path: previous })),
      )
      return {
        ok: false,
        message: copy.workspace.failed(failed.join(copy.common.clause), previous),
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
        message: copy.workspace.cannotEnter(real, messageOf(error), previous),
      }
    }

    process.env['XATION_WORKSPACE'] = real
    return {
      ok: true,
      message: copy.workspace.switched(
        real,
        !isTrusted(real),
        warnings.join(copy.common.clause),
      ),
      workspace: real,
    }
  }
}
