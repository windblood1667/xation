import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { xationHome } from '../../sdk/src/index.ts'

export type HookEvent = 'UserPromptSubmit' | 'PreToolUse' | 'PostToolUse' | 'Stop'

export interface HookRule {
  readonly matcher?: string
  readonly command: string
}

export type HookConfig = Record<string, readonly HookRule[]>

export interface HookContext {
  readonly event: HookEvent
  readonly tool?: string
  readonly args?: string
  readonly prompt?: string
  readonly cwd: string
}

export interface HookOutcome {
  readonly blocked: boolean
  readonly output: string
}

interface RunResult {
  readonly status: number | null
  readonly stdout: string
  readonly stderr: string
}

export type HookRunner = (command: string, context: HookContext, timeoutMs: number) => RunResult

export interface LoadedHooks {
  readonly config: HookConfig
  readonly warnings: readonly string[]
}

const EVENTS: readonly HookEvent[] = [
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'Stop',
]

function files(): string[] {
  const override = process.env['XATION_HOOKS_FILE']
  if (override !== undefined && override.length > 0) return [override]
  return [
    path.join(xationHome(), 'hooks.json'),
    path.join(process.cwd(), '.xation', 'hooks.json'),
  ]
}

function readRules(file: string): { config: HookConfig; warning: string | null } {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { config: {}, warning: `${file} 必须是对象` }
    }

    const config: Record<string, HookRule[]> = {}
    for (const event of EVENTS) {
      const raw = (parsed as Record<string, unknown>)[event]
      if (!Array.isArray(raw)) continue
      const rules: HookRule[] = []
      for (const entry of raw) {
        if (entry === null || typeof entry !== 'object') continue
        const record = entry as Record<string, unknown>
        if (typeof record['command'] !== 'string' || record['command'].length === 0) continue
        rules.push({
          command: record['command'],
          ...(typeof record['matcher'] === 'string' ? { matcher: record['matcher'] } : {}),
        })
      }
      if (rules.length > 0) config[event] = rules
    }

    return { config, warning: null }
  } catch (error) {
    return {
      config: {},
      warning: `${file} 读不到或不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

export function loadHooks(targets: string[] = files()): LoadedHooks {
  const config: Record<string, HookRule[]> = {}
  const warnings: string[] = []

  for (const file of targets) {
    if (!fs.existsSync(file)) continue
    const parsed = readRules(file)
    if (parsed.warning !== null) warnings.push(parsed.warning)
    for (const [event, rules] of Object.entries(parsed.config)) {
      config[event] = [...(config[event] ?? []), ...rules]
    }
  }

  return { config, warnings }
}

export interface HookEntry extends HookRule {
  readonly id: string
  readonly event: string
}

export function hookId(event: string, rule: HookRule): string {
  return createHash('sha256')
    .update(`${event}\u0000${rule.matcher ?? ''}\u0000${rule.command}`)
    .digest('hex')
    .slice(0, 12)
}

export function hookEntries(loaded: LoadedHooks): HookEntry[] {
  const entries: HookEntry[] = []
  for (const [event, rules] of Object.entries(loaded.config)) {
    for (const rule of rules) {
      entries.push({
        id: hookId(event, rule),
        event,
        command: rule.command,
        ...(rule.matcher === undefined ? {} : { matcher: rule.matcher }),
      })
    }
  }
  return entries
}

export function filterHooks(loaded: LoadedHooks, disabled: ReadonlySet<string>): LoadedHooks {
  if (disabled.size === 0) return loaded
  const config: Record<string, HookRule[]> = {}
  for (const [event, rules] of Object.entries(loaded.config)) {
    const kept = rules.filter((rule) => !disabled.has(hookId(event, rule)))
    if (kept.length > 0) config[event] = kept
  }
  return { config, warnings: loaded.warnings }
}

function matches(rule: HookRule, tool: string | undefined): boolean {
  if (tool === undefined) return true
  if (rule.matcher === undefined || rule.matcher.length === 0) return true
  try {
    return new RegExp(rule.matcher).test(tool)
  } catch {
    // matcher 不是合法正则时按字面值比较
    return rule.matcher === tool
  }
}

export function defaultRunner(command: string, context: HookContext, timeoutMs: number): RunResult {
  const environment = {
    ...process.env,
    XATION_HOOK_EVENT: context.event,
    XATION_HOOK_CWD: context.cwd,
    ...(context.tool === undefined ? {} : { XATION_HOOK_TOOL: context.tool }),
    ...(context.args === undefined ? {} : { XATION_HOOK_ARGS: context.args }),
    ...(context.prompt === undefined ? {} : { XATION_HOOK_PROMPT: context.prompt }),
  }

  const result = spawnSync(command, {
    shell: true,
    encoding: 'utf8',
    timeout: timeoutMs,
    cwd: context.cwd,
    env: environment,
  })

  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  }
}

export function runHooks(
  loaded: LoadedHooks,
  context: HookContext,
  runner: HookRunner = defaultRunner,
  timeoutMs = 30_000,
): HookOutcome {
  const rules = loaded.config[context.event] ?? []
  const outputs: string[] = []

  for (const rule of rules) {
    if (!matches(rule, context.tool)) continue
    const result = runner(rule.command, context, timeoutMs)
    const text = (result.stderr || result.stdout).trim()
    if (text.length > 0) outputs.push(text)
    if (result.status === 2) return { blocked: true, output: outputs.join('\n') }
  }

  return { blocked: false, output: outputs.join('\n') }
}
