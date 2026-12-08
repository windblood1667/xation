import { serve } from '../../sdk/src/index.ts'
import { createLspBridge } from './lsp.ts'
import { createMcpBridge } from './mcp.ts'
import { createTools } from './tools.ts'
import type { ToolCall } from './tools.ts'

const mcp = await createMcpBridge()
const lsp = await createLspBridge(process.env['XATION_WORKSPACE'] ?? process.cwd())
const tools = createTools(process.env['XATION_WORKSPACE'] ?? process.cwd(), { mcp, lsp })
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
  },
})
