import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { Client } from '../../sdk/src/index.ts'
import { parseWorkspaceLanguage, workspaceCopy } from './copy.ts'
import type { WorkspaceLanguage } from './copy.ts'
import { isTrusted } from './trust.ts'

export interface WorkspaceSwitchResult {
  readonly ok: boolean
  readonly message: string
  readonly workspace?: string
  readonly trusted?: boolean
  readonly warnings?: readonly string[]
}

function expandHome(target: string): string {
  if (target === '~') return os.homedir()
  if (target.startsWith('~/') || target.startsWith('~\\')) {
    return path.join(os.homedir(), target.slice(2))
  }
  return target
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createWorkspaceSwitch(
  loop: Client,
  tools: Client,
  policy: Client,
  jobs?: Client,
  modeClient?: Client,
) {
  const clients: ReadonlyArray<readonly [string, Client]> = [
    ['loop', loop],
    ['tools', tools],
    ['policy', policy],
    ...(jobs === undefined ? [] : [['jobs', jobs] as const]),
    ...(modeClient === undefined ? [] : [['mode', modeClient] as const]),
  ]

  return async function switchWorkspace(
    target: string,
    languageInput: WorkspaceLanguage = 'en',
  ): Promise<WorkspaceSwitchResult> {
    const language = parseWorkspaceLanguage(languageInput)
    const copy = workspaceCopy(language)
    const clientLabel = (key: string): string => {
      if (key === 'loop') return copy.loop
      if (key === 'tools') return copy.tools
      if (key === 'policy') return copy.policy
      if (key === 'jobs') return copy.jobs
      if (key === 'mode') return 'mode'
      return copy.unknown
    }
    const previous = process.env['XATION_WORKSPACE'] ?? process.cwd()
    const resolved = path.resolve(previous, expandHome(target))
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      return {
        ok: false,
        message: copy.missingDirectory(resolved),
      }
    }

    const real = fs.realpathSync(resolved)
    const results = await Promise.allSettled(
      clients.map(([, client]) => client.call('setWorkspace', { path: real })),
    )
    const failed = results.flatMap((result, index) => {
      if (result.status === 'fulfilled') return []
      const entry = clients[index]
      const name = entry === undefined ? copy.unknown : clientLabel(entry[0])
      return [`${name}${copy.labelSeparator}${errorText(result.reason)}`]
    })

    if (failed.length > 0) {
      await Promise.allSettled(
        clients.map(([, client]) => client.call('setWorkspace', { path: previous })),
      )
      return {
        ok: false,
        message: copy.failed(failed.join(copy.clause), previous),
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
        message: copy.cannotEnter(real, errorText(error), previous),
      }
    }

    process.env['XATION_WORKSPACE'] = real
    const trusted = isTrusted(real)
    return {
      ok: true,
      message: copy.switched(real, !trusted, warnings.join(copy.clause)),
      workspace: real,
      trusted,
      warnings,
    }
  }
}
