import fs from 'node:fs'
import path from 'node:path'

import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import { createPolicy } from './policy.ts'
import type { DecideInput, Mode, Policy, SessionAllowInput, ToolKind } from './policy.ts'
import { MODES } from './policy.ts'
import { loadRules } from './permissions.ts'
import { createReviewer } from './review.ts'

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
  if (policy === undefined) throw new Error('策略还没装配完成。下一步：确认宿主已启动')
  return policy
}

await serve({
  name: 'policy-basic',
  version: '0.0.1',
  provides: { policy: '1.0.0' },
  requires: { settings: '^1.0.0', 'chat-model': '^1.0.0' },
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
    allowForSession: (payload) => {
      if (typeof payload === 'string') return current().allowForSession(payload)
      const input = (payload ?? {}) as {
        name?: unknown
        kind?: unknown
        args?: unknown
        scope?: unknown
      }
      if (typeof input.name !== 'string' || input.name.trim().length === 0) {
        throw new Error('本会话授权缺少工具名。下一步：传入工具名')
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
        throw new Error(`工作目录不存在：${target}。下一步：确认路径是一个目录`)
      }
      process.chdir(target)
      process.env['XATION_WORKSPACE'] = target
      return { workspace: target }
    },
    currentWorkspace: () => ({ workspace: process.cwd() }),
  },
  onReady(runtime) {
    const settings: Client = runtime.client('settings')
    const model: Client = runtime.client('chat-model')
    policy = createPolicy(initialMode(), undefined, createReviewer(settings, model))
  },
})
