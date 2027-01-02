import type { PermissionRules } from './permissions.ts'
import { loadRules, ruleDecision } from './permissions.ts'
import type { Reviewer } from './review.ts'

export type Mode = 'manual' | 'acceptEdits' | 'plan' | 'auto' | 'deny'
export type ToolKind = 'read' | 'edit' | 'execute' | 'network'
export type Decision = 'allow' | 'deny' | 'ask'

export interface DecideInput {
  readonly tool: { readonly name: string; readonly kind: ToolKind }
  readonly args?: unknown
  readonly context?: string
  readonly scope?: string
}

export interface DecideResult {
  readonly decision: Decision
  readonly reason: string
}

export const MODES: readonly Mode[] = ['manual', 'acceptEdits', 'plan', 'auto', 'deny']

export interface SessionAllowInput {
  readonly name: string
  readonly kind?: ToolKind
  readonly args?: unknown
  readonly scope?: string
}

export interface Policy {
  decide(input: DecideInput): Promise<DecideResult>
  setMode(mode: string): Mode
  getMode(): Mode
  enterPlan(): { readonly mode: Mode; readonly previousMode: Mode }
  beginPlanExecution(): { readonly mode: Mode }
  leavePlan(): { readonly mode: Mode }
  isPlanMode(): boolean
  allowForSession(input: string | SessionAllowInput): boolean
}

export type RulesProvider = () => PermissionRules

function stableValue(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return `[${value.map(stableValue).join(',')}]`
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableValue(record[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function callKey(name: string, args: unknown, scope = ''): string {
  return `${name}\u0000${scope}\u0000${stableValue(args)}`
}

function scopedToolKey(name: string, scope: string): string {
  return `${name}\u0000${scope}`
}

export function createPolicy(
  initial: Mode = 'manual',
  rules: RulesProvider = () => loadRules().rules,
  reviewer?: Reviewer,
): Policy {
  let mode: Mode = initial
  let planReturnMode: Mode | null = initial === 'plan' ? 'manual' : null
  const allowedTools = new Set<string>()
  const allowedCalls = new Set<string>()

  return {
    async decide(input) {
      const { name, kind } = input.tool

      if (mode === 'deny') {
        return { decision: 'deny', reason: '当前模式禁止调用工具' }
      }

      const ruled = ruleDecision(rules(), name, input.args)
      if (ruled !== null) {
        if (mode === 'auto' && ruled === 'ask') {
          // auto 模式完全自动：规则里的确认项也直接放行，只有 deny 才阻止。
          return { decision: 'allow', reason: `${name} 被权限规则要求确认，auto 模式自动放行` }
        }
        return {
          decision: ruled,
          reason:
            ruled === 'deny'
              ? `${name} 被权限规则拒绝`
              : ruled === 'ask'
                ? `${name} 被权限规则要求确认`
                : `${name} 被权限规则放行`,
        }
      }

      if (
        allowedTools.has(name) ||
        allowedTools.has(scopedToolKey(name, input.scope ?? ''))
      ) {
        return { decision: 'allow', reason: `本会话已允许 ${name}` }
      }

      if (allowedCalls.has(callKey(name, input.args, input.scope))) {
        return { decision: 'allow', reason: `本会话已允许相同的 ${name} 调用` }
      }

      if (kind === 'read') {
        return { decision: 'allow', reason: '只读操作' }
      }

      switch (mode) {
        case 'plan':
          return { decision: 'deny', reason: 'plan 模式只允许读取' }
        case 'auto': {
          if (reviewer === undefined) {
            return { decision: 'allow', reason: 'auto 模式自动放行' }
          }
          // 自动审批器只给出放行或拒绝，不会产生人工确认。
          return reviewer(name, kind, input.args, input.context)
        }
        case 'acceptEdits':
          return kind === 'edit'
            ? { decision: 'allow', reason: 'acceptEdits 允许修改' }
            : { decision: 'ask', reason: `${kind} 操作需要确认` }
        case 'manual':
          return { decision: 'ask', reason: 'manual 模式需要确认' }
      }
    },

    setMode(next) {
      if (!MODES.includes(next as Mode)) {
        throw new Error(`未知模式：${next}（可选：${MODES.join(' / ')}）`)
      }
      if (next === 'plan' && mode !== 'plan') planReturnMode = mode
      if (mode === 'plan' && next !== 'plan') planReturnMode = null
      mode = next as Mode
      return mode
    },

    getMode() {
      return mode
    },

    enterPlan() {
      if (mode !== 'plan') planReturnMode = mode
      mode = 'plan'
      return { mode, previousMode: planReturnMode ?? 'manual' }
    },

    beginPlanExecution() {
      mode = 'acceptEdits'
      planReturnMode = null
      return { mode }
    },

    leavePlan() {
      mode = planReturnMode ?? 'manual'
      planReturnMode = null
      return { mode }
    },

    isPlanMode() {
      return mode === 'plan'
    },

    allowForSession(input) {
      if (typeof input === 'string') {
        if (input.trim().length === 0) {
          throw new Error('本会话授权缺少工具名')
        }
        allowedTools.add(input)
        return true
      }

      const name = input.name.trim()
      if (name.length === 0) {
        throw new Error('本会话授权缺少工具名')
      }

      if (input.kind === 'execute') {
        if (input.args === undefined) {
          throw new Error(
            '按调用授权命令时必须提供参数',
          )
        }
        allowedCalls.add(callKey(name, input.args, input.scope))
        return true
      }

      if (input.scope === undefined) allowedTools.add(name)
      else allowedTools.add(scopedToolKey(name, input.scope))
      return true
    },
  }
}
