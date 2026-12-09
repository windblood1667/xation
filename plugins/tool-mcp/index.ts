import fs from 'node:fs'
import path from 'node:path'

import { serve } from '../../sdk/src/index.ts'
import type { ToolCall } from '../../contracts/tool/types.ts'
import { createMcpBridge } from './mcp.ts'

const bridge = await createMcpBridge()
process.on('exit', () => bridge.close())

await serve({
  name: 'tool-mcp',
  version: '0.1.0',
  provides: { 'tool-mcp': '1.0.0' },
  methods: {
    list: () => bridge.tools,
    call: (payload) => {
      const call = (payload ?? {}) as ToolCall
      return bridge.call(String(call.name ?? ''), call.args ?? {})
    },
    setWorkspace: async (payload) => {
      const target = path.resolve(String((payload as { path?: unknown }).path ?? ''))
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
        throw new Error(`工作目录不存在：${target}。下一步：确认路径是一个目录`)
      }
      process.chdir(target)
      process.env['XATION_WORKSPACE'] = target
      await bridge.restart()
      return { workspace: target }
    },
    currentWorkspace: () => ({ workspace: process.env['XATION_WORKSPACE'] ?? process.cwd() }),
    describe: () => ({
      capability: 'tool-mcp',
      version: '1.0.0',
      tools: bridge.tools.map((tool) => tool.name),
    }),
  },
})
