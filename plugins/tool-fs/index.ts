import { serve } from '../../sdk/src/index.ts'
import { createMcpBridge } from './mcp.ts'
import { createTools } from './tools.ts'
import type { ToolCall } from './tools.ts'

const mcp = await createMcpBridge()
const tools = createTools(process.env['XATION_WORKSPACE'] ?? process.cwd(), { mcp })
process.on('exit', () => mcp.close())

await serve({
  name: 'tool-fs',
  version: '0.0.1',
  provides: { tool: '1.1.0' },
  methods: {
    list: () => tools.list(),
    call: (payload) => tools.call(payload as ToolCall),
  },
})
