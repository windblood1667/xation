import { attachToHub, serve } from '../../sdk/src/index.ts'
import { createCommandTool } from './tool.ts'
import type { ToolCall } from './contracts/tool/types.ts'

const tool = createCommandTool(process.env['XATION_WORKSPACE'] ?? process.cwd())

await serve({
  name: 'tool-cmd',
  version: '0.0.1',
  provides: { 'tool-cmd': '1.1.0' },
  optionalRequires: { tool: '^1.0.0' },
  methods: {
    list: () => tool.list(),
    call: (payload, context) =>
      tool.call(payload as ToolCall, { signal: context.signal }),
    stream: (payload, context) =>
      tool.stream(payload as ToolCall, { signal: context.signal }),
    setWorkspace: (payload) =>
      tool.setWorkspace(String((payload as { path?: unknown }).path ?? '')),
    currentWorkspace: () => ({ workspace: tool.currentWorkspace() }),
    describe: () => ({
      capability: 'tool-cmd',
      sourceKind: 'cmd',
      version: '1.1.0',
      workspace: tool.currentWorkspace(),
      tools: tool.list().map((entry) => entry.name),
    }),
  },
  async onReady(runtime) {
    if (!runtime.has('tool')) return
    await attachToHub(
      runtime.client('tool'),
      { name: 'tool-cmd', owner: 'tool-cmd', binding: runtime.binding() },
      'tool-cmd',
    )
  },
})
