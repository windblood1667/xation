import fs from 'node:fs'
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

function isTrustedRecord(value: unknown): boolean {
  return value === true || (typeof value === 'object' && value !== null)
}

export function isDirectoryTrusted(directory: string): boolean {
  const file = process.env['XATION_TRUST_FILE'] ?? path.join(xationHome(), 'trust.json')
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      directories?: Record<string, unknown>
    }
    if (parsed.directories === null || typeof parsed.directories !== 'object') return false
    const resolved = path.resolve(directory)
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved
    return isTrustedRecord(parsed.directories[key])
  } catch {
    // 没有信任文件或文件损坏都按“未信任”处理
    return false
  }
}

export function defaultRuleFiles(cwd: string = process.cwd()): string[] {
  const override = process.env['XATION_PERMISSIONS_FILE']
  if (override !== undefined && override.length > 0) return [override]
  const files = [path.join(xationHome(), 'permissions.json')]
  if (isDirectoryTrusted(cwd)) {
    files.push(path.join(cwd, '.xation', 'permissions.json'))
  }
  return files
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
