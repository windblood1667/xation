import fs from 'node:fs'
import path from 'node:path'

import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import { createPolicy } from './policy.ts'
import type { DecideInput, Mode, Policy, SessionAllowInput, ToolKind } from './policy.ts'
import { MODES } from './policy.ts'
import { addRule, listRulesByScope, loadRules, PermissionError, removeRule } from './permissions.ts'
import type { RuleBucket, RuleScope } from './permissions.ts'
import { createReviewer } from './review.ts'

function parseScope(value: unknown): RuleScope {
  if (value === 'project') return 'project'
  if (value === 'global' || value === undefined) return 'global'
  throw new PermissionError(`未知作用域：${String(value)}`)
}

function parseBucket(value: unknown): RuleBucket {
  if (value === 'allow' || value === 'ask' || value === 'deny') return value
  throw new PermissionError(`未知规则分组：${String(value)}`)
}

function initialMode(): Mode {
  const value = process.env['XATION_MODE']
  return value === 'acceptEdits' || value === 'plan' || value === 'auto' || value === 'deny'
    ? value
    : 'manual'
}

function parseToolKind(value: unknown): ToolKind | undefined {
  if (value === 'read' || value === 'edit' || value === 'execute' || value === 'network') {
    return value
  }
  return undefined
}

let policy: Policy | undefined

function current(): Policy {
  if (policy === undefined) throw new Error('策略还没装配完成')
  return policy
}

await serve({
  name: 'policy-basic',
  version: '0.0.1',
  optionalRequires: { 'settings-file': '^0.0.1', 'model-router': '^0.1.0' },
  methods: {
    decide: (payload) => current().decide(payload as DecideInput),
    setMode: (payload) => current().setMode(String((payload as { mode?: unknown }).mode ?? '')),
    getMode: () => current().getMode(),
    enterPlan: () => current().enterPlan(),
    beginPlanExecution: () => current().beginPlanExecution(),
    leavePlan: () => current().leavePlan(),
    isPlanMode: () => current().isPlanMode(),
    modes: () => [...MODES],
    permissions: () => loadRules(),
    permissionsByScope: () => listRulesByScope(),
    addPermissionRule: (payload) => {
      const input = (payload ?? {}) as { scope?: unknown; bucket?: unknown; pattern?: unknown }
      return addRule({
        scope: parseScope(input.scope),
        bucket: parseBucket(input.bucket),
        pattern: String(input.pattern ?? ''),
      })
    },
    removePermissionRule: (payload) => {
      const input = (payload ?? {}) as { scope?: unknown; bucket?: unknown; pattern?: unknown }
      return removeRule({
        scope: parseScope(input.scope),
        bucket: parseBucket(input.bucket),
        pattern: String(input.pattern ?? ''),
      })
    },
    allowForSession: (payload) => {
      if (typeof payload === 'string') return current().allowForSession(payload)
      const input = (payload ?? {}) as {
        name?: unknown
        kind?: unknown
        args?: unknown
        scope?: unknown
      }
      if (typeof input.name !== 'string' || input.name.trim().length === 0) {
        throw new Error('本会话授权缺少工具名')
      }

      const kind = parseToolKind(input.kind)

      const request: SessionAllowInput = {
        name: input.name,
        ...(kind === undefined ? {} : { kind }),
        ...(input.args === undefined ? {} : { args: input.args }),
        ...(typeof input.scope === 'string' ? { scope: input.scope } : {}),
      }
      return current().allowForSession(request)
    },
    setWorkspace: (payload) => {
      const target = path.resolve(String((payload as { path?: unknown }).path ?? ''))
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
        throw new Error(`工作目录不存在：${target}`)
      }
      process.chdir(target)
      process.env['XATION_WORKSPACE'] = target
      return { workspace: target }
    },
    currentWorkspace: () => ({ workspace: process.cwd() }),
  },
  onReady(runtime) {
    const settings: Client | undefined = runtime.has('settings-file') ? runtime.client('settings-file') : undefined
    const model: Client | undefined = runtime.has('model-router') ? runtime.client('model-router') : undefined
    policy = createPolicy(initialMode(), undefined, createReviewer(settings, model))
  },
})
