import { serve } from '../../sdk/src/index.ts'
import { createCommandTool } from './tool.ts'
import type { ToolCall } from '../../contracts/tool/types.ts'

const tool = createCommandTool(process.env['XATION_WORKSPACE'] ?? process.cwd())

await serve({
  name: 'tool-cmd',
  version: '0.0.1',
  provides: { tool: '1.1.0' },
  methods: {
    list: () => tool.list(),
    call: (payload) => tool.call(payload as ToolCall),
  },
})
