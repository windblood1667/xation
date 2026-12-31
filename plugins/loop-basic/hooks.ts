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

function isDirectoryTrusted(directory: string): boolean {
  const file = process.env['XATION_TRUST_FILE'] ?? path.join(xationHome(), 'trust.json')
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      directories?: Record<string, unknown>
    }
    if (parsed.directories === null || typeof parsed.directories !== 'object') return false
    const resolved = path.resolve(directory)
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved
    const entry = parsed.directories[key]
    return entry === true || (typeof entry === 'object' && entry !== null)
  } catch {
    // 没有信任文件或文件损坏时一律按未信任处理
    return false
  }
}

function files(cwd: string = process.cwd()): { targets: string[]; skippedUntrusted: string | null } {
  const override = process.env['XATION_HOOKS_FILE']
  if (override !== undefined && override.length > 0) return { targets: [override], skippedUntrusted: null }
  const targets = [path.join(xationHome(), 'hooks.json')]
  const projectFile = path.join(path.resolve(cwd), '.xation', 'hooks.json')
  if (fs.existsSync(projectFile)) {
    if (isDirectoryTrusted(cwd)) {
      targets.push(projectFile)
      return { targets, skippedUntrusted: null }
    }
    return { targets, skippedUntrusted: projectFile }
  }
  return { targets, skippedUntrusted: null }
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

export function loadHooks(targets?: string[]): LoadedHooks {
  const config: Record<string, HookRule[]> = {}
  const warnings: string[] = []
  const resolved = targets === undefined ? files() : { targets, skippedUntrusted: null }
  if (resolved.skippedUntrusted !== null) {
    warnings.push(`跳过未信任目录的项目钩子：${resolved.skippedUntrusted}`)
  }

  for (const file of resolved.targets) {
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

export type AsyncHookRunner = (
  command: string,
  context: HookContext,
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<RunResult>

export async function defaultAsyncRunner(
  command: string,
  context: HookContext,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<RunResult> {
  const { spawn } = await import('node:child_process')
  const environment = {
    ...process.env,
    XATION_HOOK_EVENT: context.event,
    XATION_HOOK_CWD: context.cwd,
    ...(context.tool === undefined ? {} : { XATION_HOOK_TOOL: context.tool }),
    ...(context.args === undefined ? {} : { XATION_HOOK_ARGS: context.args }),
    ...(context.prompt === undefined ? {} : { XATION_HOOK_PROMPT: context.prompt }),
  }

  return new Promise((resolve) => {
    const child = spawn(command, {
      shell: true,
      cwd: context.cwd,
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let done = false
    const finish = (status: number | null): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (signal !== undefined) signal.removeEventListener('abort', onAbort)
      resolve({ status, stdout, stderr })
    }
    const stopChild = (): void => {
      try {
        child.kill('SIGTERM')
      } catch {
        // 子进程可能已退出
      }
    }
    const onAbort = (): void => {
      stopChild()
      finish(null)
    }
    const timer = setTimeout(() => {
      stopChild()
      finish(null)
    }, timeoutMs)
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', () => finish(null))
    child.on('close', (code) => finish(code))
  })
}

export async function runHooksAsync(
  loaded: LoadedHooks,
  context: HookContext,
  options: {
    readonly runner?: AsyncHookRunner
    readonly timeoutMs?: number
    readonly signal?: AbortSignal
  } = {},
): Promise<HookOutcome> {
  const rules = loaded.config[context.event] ?? []
  const outputs: string[] = []
  const runner = options.runner ?? defaultAsyncRunner
  const timeoutMs = options.timeoutMs ?? 30_000

  for (const rule of rules) {
    if (options.signal?.aborted) return { blocked: false, output: outputs.join('\n') }
    if (!matches(rule, context.tool)) continue
    const result = await runner(rule.command, context, timeoutMs, options.signal)
    const text = (result.stderr || result.stdout).trim()
    if (text.length > 0) outputs.push(text)
    if (result.status === 2) return { blocked: true, output: outputs.join('\n') }
  }

  return { blocked: false, output: outputs.join('\n') }
}
