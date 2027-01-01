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

export class PermissionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PermissionError'
  }
}

export type RuleScope = 'global' | 'project'
export type RuleBucket = 'allow' | 'ask' | 'deny'

export interface ScopedRules {
  readonly scope: RuleScope
  readonly file: string
  readonly trusted: boolean
  readonly rules: PermissionRules
  readonly warnings: readonly string[]
}

export function ruleFileForScope(scope: RuleScope, cwd: string = process.cwd()): string {
  const override = process.env['XATION_PERMISSIONS_FILE']
  if (scope === 'global') {
    return override !== undefined && override.length > 0
      ? override
      : path.join(xationHome(), 'permissions.json')
  }
  return path.join(path.resolve(cwd), '.xation', 'permissions.json')
}

function readSingleRuleFile(file: string): { rules: PermissionRules; warnings: string[] } {
  if (!fs.existsSync(file)) return { rules: EMPTY_RULES, warnings: [] }
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { rules: EMPTY_RULES, warnings: [`${file} 必须是对象`] }
    }
    const record = parsed as Record<string, unknown>
    return {
      rules: {
        allow: stringsOf(record['allow']),
        ask: stringsOf(record['ask']),
        deny: stringsOf(record['deny']),
      },
      warnings: [],
    }
  } catch (error) {
    return {
      rules: EMPTY_RULES,
      warnings: [`${file} 读不到或不是合法 JSON：${error instanceof Error ? error.message : String(error)}`],
    }
  }
}

function writeRuleFile(file: string, rules: PermissionRules): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`
  const payload = {
    allow: [...rules.allow],
    ask: [...rules.ask],
    deny: [...rules.deny],
  }
  fs.writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  fs.renameSync(temp, file)
}

export function listRulesByScope(cwd: string = process.cwd()): {
  readonly global: ScopedRules
  readonly project: ScopedRules
} {
  const globalFile = ruleFileForScope('global', cwd)
  const globalLoaded = readSingleRuleFile(globalFile)
  const trusted = isDirectoryTrusted(cwd)
  const projectFile = ruleFileForScope('project', cwd)
  const projectLoaded = trusted ? readSingleRuleFile(projectFile) : { rules: EMPTY_RULES, warnings: [] }
  return {
    global: {
      scope: 'global',
      file: globalFile,
      trusted: true,
      rules: globalLoaded.rules,
      warnings: globalLoaded.warnings,
    },
    project: {
      scope: 'project',
      file: projectFile,
      trusted,
      rules: projectLoaded.rules,
      warnings: projectLoaded.warnings,
    },
  }
}

export function addRule(input: {
  readonly scope: RuleScope
  readonly bucket: RuleBucket
  readonly pattern: string
  readonly cwd?: string
}): ScopedRules {
  const cwd = input.cwd ?? process.cwd()
  const pattern = input.pattern.trim()
  if (pattern.length === 0) {
    throw new PermissionError('权限规则不能为空')
  }
  if (input.scope === 'project' && !isDirectoryTrusted(cwd)) {
    throw new PermissionError('当前目录尚未信任，无法写入项目权限规则')
  }
  const file = ruleFileForScope(input.scope, cwd)
  const loaded = readSingleRuleFile(file)
  const current = loaded.rules[input.bucket]
  const nextBucket = current.includes(pattern) ? current : [...current, pattern]
  const nextRules: PermissionRules = {
    ...loaded.rules,
    [input.bucket]: nextBucket,
  }
  writeRuleFile(file, nextRules)
  return {
    scope: input.scope,
    file,
    trusted: true,
    rules: nextRules,
    warnings: [],
  }
}

export function removeRule(input: {
  readonly scope: RuleScope
  readonly bucket: RuleBucket
  readonly pattern: string
  readonly cwd?: string
}): ScopedRules {
  const cwd = input.cwd ?? process.cwd()
  const pattern = input.pattern.trim()
  if (input.scope === 'project' && !isDirectoryTrusted(cwd)) {
    throw new PermissionError('当前目录尚未信任，无法修改项目权限规则')
  }
  const file = ruleFileForScope(input.scope, cwd)
  const loaded = readSingleRuleFile(file)
  const nextRules: PermissionRules = {
    ...loaded.rules,
    [input.bucket]: loaded.rules[input.bucket].filter((item) => item !== pattern),
  }
  writeRuleFile(file, nextRules)
  return {
    scope: input.scope,
    file,
    trusted: true,
    rules: nextRules,
    warnings: [],
  }
}

export function commandTextFromArgs(args: unknown): string {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return ''
  const record = args as Record<string, unknown>
  if (typeof record['command'] === 'string') return record['command'].trim()
  if (typeof record['cmd'] === 'string') return record['cmd'].trim()
  if (typeof record['program'] === 'string') {
    const prog = record['program'].trim()
    const rest = Array.isArray(record['args'])
      ? record['args'].filter((item): item is string => typeof item === 'string').join(' ')
      : ''
    return rest.length > 0 ? `${prog} ${rest}`.trim() : prog
  }
  return ''
}

export function commandHeader(args: unknown): string {
  const full = commandTextFromArgs(args).replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  if (full.length === 0) return ''
  const tokens = full.split(/\s+/).filter((t) => t.length > 0)
  if (tokens.length === 0) return ''
  const head = tokens[0] ?? ''
  if (tokens.length >= 2 && /^(git|npm|pnpm|yarn|cargo|go|docker|kubectl|python|python3|node)$/i.test(head)) {
    return `${head} ${tokens[1]}`
  }
  return head
}

const SHELL_CHAINING_PATTERN = /(&&|\|\||[;|\r\n`\x00]|\$\()/

export function containsShellChaining(command: string): boolean {
  return SHELL_CHAINING_PATTERN.test(command)
}

export interface MatchOptions {
  readonly blockShellChaining?: boolean
}

export function matchesTool(
  pattern: string,
  name: string,
  args?: unknown,
  options: MatchOptions = {},
): boolean {
  const trimmed = pattern.trim()
  if (trimmed.length === 0) return false
  const colon = trimmed.indexOf(':')
  if (colon > 0) {
    const toolPart = trimmed.slice(0, colon).trim()
    const argPart = trimmed.slice(colon + 1).trim()
    if (!wildcardMatches(toolPart, name)) return false
    const cmd = commandTextFromArgs(args)
    if (cmd.length === 0) return false
    if (options.blockShellChaining === true && argPart.includes('*') && containsShellChaining(cmd)) {
      return false
    }
    return wildcardMatches(argPart, cmd)
  }
  return wildcardMatches(trimmed, name)
}

function wildcardMatches(pattern: string, text: string): boolean {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`).test(text)
}

export function ruleDecision(
  rules: PermissionRules,
  name: string,
  args?: unknown,
): 'allow' | 'deny' | 'ask' | null {
  if (rules.deny.some((pattern) => matchesTool(pattern, name, args))) return 'deny'
  if (rules.ask.some((pattern) => matchesTool(pattern, name, args))) return 'ask'
  if (
    rules.allow.some((pattern) =>
      matchesTool(pattern, name, args, { blockShellChaining: true }),
    )
  ) {
    return 'allow'
  }
  return null
}
