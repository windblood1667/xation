import { serve } from '../../sdk/src/index.ts'
import { createPolicy } from './policy.ts'
import type { DecideInput, Mode } from './policy.ts'
import { MODES } from './policy.ts'
import { loadRules } from './permissions.ts'

function initialMode(): Mode {
  const value = process.env['XATION_MODE']
  return value === 'acceptEdits' || value === 'plan' || value === 'auto' ? value : 'manual'
}

const policy = createPolicy(initialMode())

await serve({
  name: 'policy-basic',
  version: '0.0.1',
  provides: { policy: '1.0.0' },
  methods: {
    decide: (payload) => policy.decide(payload as DecideInput),
    setMode: (payload) => policy.setMode(String((payload as { mode?: unknown }).mode ?? '')),
    getMode: () => policy.getMode(),
    modes: () => [...MODES],
    permissions: () => loadRules(),
    allowForSession: (payload) => policy.allowForSession(String((payload as { name?: unknown }).name ?? '')),
  },
})
