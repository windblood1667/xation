import { serve } from '../../sdk/src/index.ts'
import { createCommandHub } from './commands.ts'
import type { CommandRequest } from './commands.ts'

let hub: ReturnType<typeof createCommandHub> | undefined

function current(): ReturnType<typeof createCommandHub> {
  if (hub === undefined) {
    throw new Error('命令中心插件还没装配完成。下一步：确认宿主已启动')
  }
  return hub
}

await serve({
  name: 'command-hub',
  version: '0.1.0',
  provides: { commands: '1.0.0' },
  requires: {
    'chat-loop': '^1.0.0',
    'chat-model': '^1.0.0',
    tool: '^1.0.0',
    policy: '^1.0.0',
    mode: '^1.0.0',
    host: '^1.0.0',
    settings: '^1.0.0',
    diagnostics: '^1.0.0',
    workspace: '^1.0.0',
    market: '^1.0.0',
    'model-profiles': '^1.0.0',
  },
  optionalRequires: {
    jobs: '^1.0.0',
    subagent: '^1.0.0',
  },
  methods: {
    execute: (payload) => current().execute((payload ?? {}) as CommandRequest),
  },
  onReady(runtime) {
    hub = createCommandHub({
      loop: runtime.client('chat-loop'),
      model: runtime.client('chat-model'),
      tools: runtime.client('tool'),
      policy: runtime.client('policy'),
      mode: runtime.client('mode'),
      host: runtime.client('host'),
      settings: runtime.client('settings'),
      diagnostics: runtime.client('diagnostics'),
      workspace: runtime.client('workspace'),
      market: runtime.client('market'),
      modelProfiles: runtime.client('model-profiles'),
      ...(runtime.has('jobs') ? { jobs: runtime.client('jobs') } : {}),
      ...(runtime.has('subagent') ? { subagent: runtime.client('subagent') } : {}),
    })
  },
})
