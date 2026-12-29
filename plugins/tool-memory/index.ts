import fs from 'node:fs'
import path from 'node:path'

import { attachToHub, serve } from '../../sdk/src/index.ts'
import type { ToolCall } from './contracts/tool/types.ts'
import { createMemoryTools } from './memory.ts'

const tools = createMemoryTools()

await serve({
  name: 'tool-memory',
  version: '0.1.0',
  provides: { 'tool-memory': '1.0.0' },
  optionalRequires: { tool: '^1.0.0' },
  methods: {
    list: () => tools.list(),
    call: (payload) => tools.call(payload as ToolCall),
    setWorkspace: (payload) => {
      const target = path.resolve(String((payload as { path?: unknown }).path ?? ''))
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
        throw new Error(`工作目录不存在：${target}。下一步：确认路径是一个目录`)
      }
      process.chdir(target)
      return { workspace: target }
    },
    describe: () => ({
      capability: 'tool-memory',
      sourceKind: 'memory',
      version: '1.0.0',
      tools: tools.list().map((tool) => tool.name),
    }),
  },
  async onReady(runtime) {
    if (!runtime.has('tool')) return
    await attachToHub(
      runtime.client('tool'),
      { name: 'tool-memory', owner: 'tool-memory', binding: runtime.binding() },
      'tool-memory',
    )
  },
})
