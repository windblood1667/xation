import { attachToHub, serve } from '../../sdk/src/index.ts'
import { createLspBridge } from './lsp.ts'
import { createTools } from './tools.ts'
import type { ToolCall } from './tools.ts'

const initialWorkspace = process.env['XATION_WORKSPACE'] ?? process.cwd()
const lsp = await createLspBridge(initialWorkspace)
const tools = createTools(initialWorkspace, { lsp })
process.on('exit', () => {
  lsp.close()
})

await serve({
  name: 'tool-fs',
  version: '0.0.1',
  provides: { 'tool-fs': '1.1.0' },
  optionalRequires: { tool: '^1.0.0' },
  methods: {
    list: () => tools.list(),
    call: (payload) => tools.call(payload as ToolCall),
    setWorkspace: async (payload) => {
      const target = String((payload as { path?: unknown }).path ?? '')
      const result = tools.setWorkspace(target)
      process.chdir(result.workspace)
      process.env['XATION_WORKSPACE'] = result.workspace
      await lsp.restart(result.workspace)
      return result
    },
    currentWorkspace: () => ({ workspace: tools.currentWorkspace() }),
    describe: () => ({
      capability: 'tool-fs',
      sourceKind: 'fs',
      version: '1.1.0',
      workspace: tools.currentWorkspace(),
      tools: tools.list().map((tool) => tool.name),
    }),
  },
  async onReady(runtime) {
    if (!runtime.has('tool')) return
    await attachToHub(
      runtime.client('tool'),
      { name: 'tool-fs', owner: 'tool-fs', binding: runtime.binding() },
      'tool-fs',
    )
  },
})
