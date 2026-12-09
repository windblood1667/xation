import { serve } from '../../sdk/src/index.ts'
import { createLspBridge } from './lsp.ts'
import { createMcpBridge } from './mcp.ts'
import { createTools } from './tools.ts'
import type { ToolCall } from './tools.ts'

const initialWorkspace = process.env['XATION_WORKSPACE'] ?? process.cwd()
const mcp = await createMcpBridge()
const lsp = await createLspBridge(initialWorkspace)
const tools = createTools(initialWorkspace, { mcp, lsp })
process.on('exit', () => {
  mcp.close()
  lsp.close()
})

await serve({
  name: 'tool-fs',
  version: '0.0.1',
  provides: { tool: '1.1.0' },
  methods: {
    list: () => tools.list(),
    call: (payload) => tools.call(payload as ToolCall),
    setWorkspace: async (payload) => {
      const target = String((payload as { path?: unknown }).path ?? '')
      const result = tools.setWorkspace(target)
      process.chdir(result.workspace)
      process.env['XATION_WORKSPACE'] = result.workspace
      await mcp.restart()
      await lsp.restart(result.workspace)
      return result
    },
    currentWorkspace: () => ({ workspace: tools.currentWorkspace() }),
  },
})
