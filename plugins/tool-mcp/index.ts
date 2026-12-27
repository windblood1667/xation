import fs from 'node:fs'
import path from 'node:path'

import { attachToHub, serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import type { ToolCall } from './contracts/tool/types.ts'
import { DEFAULT_MCP_FILES_LABEL, resolveConfigFiles } from './files.ts'
import { createMcpBridge } from './mcp.ts'
import type { McpBridge, McpConfigFile, McpOptions } from './mcp.ts'
import { isTrusted } from './trust.ts'

let workspace = process.env['XATION_WORKSPACE'] ?? process.cwd()
let settings: Client | undefined

let resolveBridge: (bridge: McpBridge) => void = () => {}
const ready = new Promise<McpBridge>((resolve) => {
  resolveBridge = resolve
})

async function configFiles(): Promise<McpConfigFile[]> {
  let value = ''
  settings = await runtime.available('settings') ? runtime.client('settings') : undefined
  if (settings !== undefined) {
    try {
      const all = (await settings.call('all', {})) as Record<string, string>
      value = all['mcp.files'] ?? ''
    } catch {
      // 设置不可用时使用默认检测列表
    }
  }
  return resolveConfigFiles({ workspace, value })
}

async function mcpOptions(): Promise<McpOptions> {
  return { workspace, files: await configFiles(), trusted: isTrusted(workspace) }
}

const runtime = await serve({
  name: 'tool-mcp',
  version: '0.1.0',
  provides: { 'tool-mcp': '1.0.0' },
  optionalRequires: { settings: '^1.0.0', tool: '^1.0.0' },
  methods: {
    list: async () => (await ready).tools,
    call: async (payload) => {
      const call = (payload ?? {}) as ToolCall
      return (await ready).call(String(call.name ?? ''), call.args ?? {})
    },
    setWorkspace: async (payload) => {
      const target = path.resolve(String((payload as { path?: unknown }).path ?? ''))
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
        throw new Error(`工作目录不存在：${target}。下一步：确认路径是一个目录`)
      }

      process.chdir(target)
      process.env['XATION_WORKSPACE'] = target
      workspace = target

      const bridge = await ready
      await bridge.restart(await mcpOptions())
      return { workspace: target, warnings: bridge.describe().warnings }
    },
    currentWorkspace: () => ({ workspace }),
    describe: async () => {
      const bridge = await ready
      return { capability: 'tool-mcp', sourceKind: 'mcp', version: '1.0.0', ...bridge.describe() }
    },
    reload: async () => {
      const bridge = await ready
      await bridge.restart(await mcpOptions())
      return { capability: 'tool-mcp', sourceKind: 'mcp', version: '1.0.0', ...bridge.describe() }
    },
  },
  async onReady(rt) {
    if (!rt.has('tool')) return
    await attachToHub(
      rt.client('tool'),
      { name: 'tool-mcp', owner: 'tool-mcp', binding: rt.binding() },
      'tool-mcp',
    )
  },
})

settings = runtime.has('settings') ? runtime.client('settings') : undefined
if (settings !== undefined) {
  try {
    await settings.call('register', {
      plugin: 'tool-mcp',
      items: [
        {
          key: 'mcp.files',
          label: 'MCP 配置检测',
          kind: 'text',
          default: DEFAULT_MCP_FILES_LABEL,
        },
      ],
    })
  } catch {
    // 设置插件不可用时仍然使用默认检测列表；/config 里也不会出现这一项
  }
}
const bridge = await createMcpBridge(await mcpOptions())
resolveBridge(bridge)
process.on('exit', () => bridge.close())
