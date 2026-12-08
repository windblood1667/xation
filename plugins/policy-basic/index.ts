import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import { createPolicy } from './policy.ts'
import type { DecideInput, Mode, Policy } from './policy.ts'
import { MODES } from './policy.ts'
import { loadRules } from './permissions.ts'
import { createReviewer } from './review.ts'

function initialMode(): Mode {
  const value = process.env['XATION_MODE']
  return value === 'acceptEdits' || value === 'plan' || value === 'auto' ? value : 'manual'
}

let policy: Policy | undefined

function current(): Policy {
  if (policy === undefined) throw new Error('策略还没装配完成。下一步：确认宿主已启动')
  return policy
}

const runtime = await serve({
  name: 'policy-basic',
  version: '0.0.1',
  provides: { policy: '1.0.0' },
  requires: { settings: '^1.0.0', 'chat-model': '^1.2.0' },
  methods: {
    decide: (payload) => current().decide(payload as DecideInput),
    setMode: (payload) => current().setMode(String((payload as { mode?: unknown }).mode ?? '')),
    getMode: () => current().getMode(),
    modes: () => [...MODES],
    permissions: () => loadRules(),
    allowForSession: (payload) =>
      current().allowForSession(String((payload as { name?: unknown }).name ?? '')),
  },
})

let settings: Client
let model: Client
settings = runtime.client('settings')
model = runtime.client('chat-model')
policy = createPolicy(initialMode(), undefined, createReviewer(settings, model))
