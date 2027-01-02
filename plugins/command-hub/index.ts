import { serve } from '../../sdk/src/index.ts'
import type { Runtime } from '../../sdk/src/index.ts'
import { createCommandHub } from './commands.ts'
import type { CommandRequest } from './commands.ts'
import { createCommandRegistry } from './registry.ts'

let activeRuntime: Runtime | undefined
let hub: ReturnType<typeof createCommandHub> | undefined

function current(): ReturnType<typeof createCommandHub> {
  if (hub === undefined) {
    throw new Error('命令中心插件还没装配完成')
  }
  return hub
}

const registry = createCommandRegistry((owner, binding) => {
  if (activeRuntime === undefined) {
    throw new Error('命令中心运行时尚未就绪')
  }
  const client = activeRuntime.peer(owner, binding)
  return { client, close: () => client.close() }
})

await serve({
  name: 'command-hub',
  version: '0.1.0',
  requires: {
    host: '^1.0.0',
  },
  optionalRequires: {
    'loop-basic': '^0.0.1',
    'model-router': '^0.1.0',
    'tool-hub': '^0.1.0',
    'policy-basic': '^0.0.1',
    'mode-file': '^0.0.1',
    'settings-file': '^0.0.1',
    'workspace-ops': '^0.1.0',
    'model-registry': '^0.1.0',
    'job-runner': '^0.0.1',
  },
  methods: {
    attach: (payload, context) => registry.attach(payload, context.signal),
    commands: () => registry.list(),
    execute: (payload) => current().execute((payload ?? {}) as CommandRequest),
  },
  onReady(readyRuntime) {
    activeRuntime = readyRuntime
    hub = createCommandHub({
      host: readyRuntime.client('host'),
      registry,
      ...(readyRuntime.has('loop-basic') ? { loop: readyRuntime.client('loop-basic') } : {}),
      ...(readyRuntime.has('model-router') ? { model: readyRuntime.client('model-router') } : {}),
      ...(readyRuntime.has('tool-hub') ? { tools: readyRuntime.client('tool-hub') } : {}),
      ...(readyRuntime.has('policy-basic') ? { policy: readyRuntime.client('policy-basic') } : {}),
      ...(readyRuntime.has('mode-file') ? { mode: readyRuntime.client('mode-file') } : {}),
      ...(readyRuntime.has('settings-file') ? { settings: readyRuntime.client('settings-file') } : {}),
      ...(readyRuntime.has('workspace-ops') ? { workspace: readyRuntime.client('workspace-ops') } : {}),
      ...(readyRuntime.has('model-registry') ? { modelProfiles: readyRuntime.client('model-registry') } : {}),
      ...(readyRuntime.has('job-runner') ? { jobs: readyRuntime.client('job-runner') } : {}),
    })
  },
})
