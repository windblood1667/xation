import { attachToHub, serve } from '../../sdk/src/index.ts'
import type { ToolCall, Tools } from './contracts/tool/types.ts'
import { ConfigToolError, createConfigTools } from './config-tools.ts'

let tools: Tools = createConfigTools()

await serve({
  name: 'tool-config',
  version: '0.1.0',
  provides: { 'tool-config': '1.0.0' },
  optionalRequires: {
    tool: '^1.0.0',
    settings: '^1.0.0',
    events: '^1.0.0',
    market: '^1.0.0',
  },
  methods: {
    list: () => tools.list(),
    call: (payload) => {
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new ConfigToolError('tool-config 调用参数必须是对象。下一步：提供 name 和 args')
      }
      return tools.call(payload as ToolCall)
    },
    describe: () => ({
      capability: 'tool-config',
      sourceKind: 'config',
      version: '1.0.0',
      tools: tools.list().map((tool) => tool.name),
    }),
  },
  async onReady(runtime) {
    tools = createConfigTools({
      settings: runtime.has('settings') ? runtime.client('settings') : undefined,
      events: runtime.has('events') ? runtime.client('events') : undefined,
      market: runtime.has('market') ? runtime.client('market') : undefined,
    })
    if (!runtime.has('tool')) return
    await attachToHub(
      runtime.client('tool'),
      { name: 'tool-config', owner: 'tool-config', binding: runtime.binding() },
      'tool-config',
    )
  },
})
