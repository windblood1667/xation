import { attachToHub, serve } from '../../sdk/src/index.ts'
import type { ToolCall, Tools } from './contracts/tool/types.ts'
import { ConfigToolError, createConfigTools } from './config-tools.ts'

let tools: Tools = createConfigTools()

await serve({
  name: 'tool-config',
  version: '0.1.0',
  optionalRequires: {
    'tool-hub': '^0.1.0',
    'settings-file': '^0.0.1',
    events: '^0.0.1',
    'market-local': '^0.1.0',
  },
  methods: {
    list: () => tools.list(),
    call: (payload) => {
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new ConfigToolError('tool-config 调用参数必须是对象')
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
      settings: runtime.has('settings-file') ? runtime.client('settings-file') : undefined,
      events: runtime.has('events') ? runtime.client('events') : undefined,
      market: runtime.has('market-local') ? runtime.client('market-local') : undefined,
    })
    if (!runtime.has('tool-hub')) return
    await attachToHub(
      runtime.client('tool-hub'),
      { name: 'tool-config', owner: 'tool-config', binding: runtime.binding() },
      'tool-config',
    )
  },
})
