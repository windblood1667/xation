import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { xationHome } from '../../sdk/src/index.ts'

export interface PermissionRules {
  readonly allow: readonly string[]
  readonly ask: readonly string[]
  readonly deny: readonly string[]
}

export const EMPTY_RULES: PermissionRules = { allow: [], ask: [], deny: [] }

export interface LoadedRules {
  readonly rules: PermissionRules
  readonly files: readonly string[]
  readonly warnings: readonly string[]
}

export function defaultRuleFiles(): string[] {
  const override = process.env['XATION_PERMISSIONS_FILE']
  if (override !== undefined && override.length > 0) return [override]
  return [
    path.join(xationHome(), 'permissions.json'),
    path.join(process.cwd(), '.xation', 'permissions.json'),
  ]
}

function stringsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
}

export function loadRules(files: string[] = defaultRuleFiles()): LoadedRules {
  const allow: string[] = []
  const ask: string[] = []
  const deny: string[] = []
  const warnings: string[] = []

  for (const file of files) {
    if (!fs.existsSync(file)) continue

    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        warnings.push(`${file} 必须是对象`)
        continue
      }

      const record = parsed as Record<string, unknown>
      allow.push(...stringsOf(record['allow']))
      ask.push(...stringsOf(record['ask']))
      deny.push(...stringsOf(record['deny']))
    } catch (error) {
      warnings.push(`${file} 读不到或不是合法 JSON：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  return { rules: { allow, ask, deny }, files, warnings }
}

export function matchesTool(pattern: string, name: string): boolean {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`).test(name)
}

export function ruleDecision(
  rules: PermissionRules,
  name: string,
): 'allow' | 'deny' | 'ask' | null {
  if (rules.deny.some((pattern) => matchesTool(pattern, name))) return 'deny'
  if (rules.ask.some((pattern) => matchesTool(pattern, name))) return 'ask'
  if (rules.allow.some((pattern) => matchesTool(pattern, name))) return 'allow'
  return null
}
