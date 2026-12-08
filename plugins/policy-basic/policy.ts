import type { PermissionRules } from './permissions.ts'
import { loadRules, ruleDecision } from './permissions.ts'
import type { Reviewer } from './review.ts'

export type Mode = 'manual' | 'acceptEdits' | 'plan' | 'auto'
export type ToolKind = 'read' | 'edit' | 'execute' | 'network'
export type Decision = 'allow' | 'deny' | 'ask'

export interface DecideInput {
  readonly tool: { readonly name: string; readonly kind: ToolKind }
  readonly args?: unknown
}

export interface DecideResult {
  readonly decision: Decision
  readonly reason: string
}

export const MODES: readonly Mode[] = ['manual', 'acceptEdits', 'plan', 'auto']

export interface Policy {
  decide(input: DecideInput): Promise<DecideResult>
  setMode(mode: string): Mode
  getMode(): Mode
  allowForSession(name: string): boolean
}

export type RulesProvider = () => PermissionRules

export function createPolicy(
  initial: Mode = 'manual',
  rules: RulesProvider = () => loadRules().rules,
  reviewer?: Reviewer,
): Policy {
  let mode: Mode = initial
  const allowed = new Set<string>()

  return {
    async decide(input) {
      const { name, kind } = input.tool

      const ruled = ruleDecision(rules(), name)
      if (ruled !== null) {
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

      if (allowed.has(name)) {
        return { decision: 'allow', reason: `本会话已允许 ${name}` }
      }

      if (kind === 'read') {
        return { decision: 'allow', reason: '只读操作' }
      }

      switch (mode) {
        case 'plan':
          return { decision: 'deny', reason: 'plan 模式只允许读取' }
        case 'auto':
          return reviewer === undefined
            ? { decision: 'allow', reason: 'auto 模式放行' }
            : reviewer(name, kind, input.args)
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
        throw new Error(`未知模式：${next}。下一步：用 ${MODES.join(' / ')} 之一`)
      }
      mode = next as Mode
      return mode
    },

    getMode() {
      return mode
    },

    allowForSession(name) {
      allowed.add(name)
      return true
    },
  }
}
