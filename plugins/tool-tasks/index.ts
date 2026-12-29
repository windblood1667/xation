import { attachToHub, serve } from '../../sdk/src/index.ts'
import type { ToolCall } from './contracts/tool/types.ts'
import { createTaskTools } from './tasks.ts'

const tools = createTaskTools()

await serve({
  name: 'tool-tasks',
  version: '0.1.0',
  provides: { 'tool-tasks': '1.0.0' },
  optionalRequires: { tool: '^1.0.0' },
  methods: {
    list: () => tools.list(),
    call: (payload) => tools.call(payload as ToolCall),
    describe: () => ({
      capability: 'tool-tasks',
      sourceKind: 'tasks',
      version: '1.0.0',
      tools: tools.list().map((tool) => tool.name),
    }),
  },
  async onReady(runtime) {
    if (!runtime.has('tool')) return
    await attachToHub(
      runtime.client('tool'),
      { name: 'tool-tasks', owner: 'tool-tasks', binding: runtime.binding() },
      'tool-tasks',
    )
  },
})
