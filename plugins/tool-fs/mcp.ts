import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { ToolDescriptor } from '../../contracts/tool/types.ts'
import { xationHome } from '../../sdk/src/index.ts'

interface ServerConfig {
  readonly command: string
  readonly args?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
}

interface RawTool {
  readonly name?: unknown
  readonly description?: unknown
  readonly inputSchema?: unknown
}

interface Pending {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  readonly timer: NodeJS.Timeout
}

const TIMEOUT_MS = 30_000

class Server {
  readonly name: string
  private readonly config: ServerConfig
  private child: ReturnType<typeof spawn> | null = null
  private buffer = ''
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private readonly tools = new Map<string, RawTool>()

  constructor(name: string, config: ServerConfig) {
    this.name = name
    this.config = config
  }

  async start(): Promise<void> {
    this.child = spawn(this.config.command, [...(this.config.args ?? [])], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...(this.config.env ?? {}) },
    })

    this.child.stdout?.setEncoding('utf8')
    this.child.stdout?.on('data', (chunk: string) => this.consume(chunk))
    this.child.on('exit', () => this.failAll())
    this.child.on('error', (error) => this.failAll(error))

    await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'xation', version: '0.0.1' },
    })
    this.notify('notifications/initialized', {})

    const listed = (await this.request('tools/list', {})) as { tools?: RawTool[] }
    for (const tool of listed.tools ?? []) {
      if (typeof tool.name === 'string') this.tools.set(tool.name, tool)
    }
  }

  descriptors(): ToolDescriptor[] {
    return [...this.tools.entries()].map(([name, tool]) => ({
      name: `mcp__${this.name}__${name}`,
      kind: 'network',
      description: typeof tool.description === 'string' ? tool.description : `MCP ${this.name}/${name}`,
      parameters:
        tool.inputSchema !== null && typeof tool.inputSchema === 'object'
          ? (tool.inputSchema as Record<string, unknown>)
          : { type: 'object' },
    }))
  }

  has(toolName: string): boolean {
    return this.tools.has(toolName)
  }

  async call(toolName: string, args: Record<string, unknown>): Promise<string> {
    const result = (await this.request('tools/call', { name: toolName, arguments: args })) as {
      content?: Array<{ type?: string; text?: string }>
      isError?: boolean
    }

    const text = (result.content ?? [])
      .filter((item) => item.type === 'text' && typeof item.text === 'string')
      .map((item) => item.text)
      .join('\n')

    if (text.length > 0) return result.isError === true ? `MCP 工具报错：${text}` : text
    return JSON.stringify(result)
  }

  close(): void {
    this.child?.kill()
    this.failAll()
  }

  private notify(method: string, params: unknown): void {
    this.write({ jsonrpc: '2.0', method, params })
  }

  private request(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId
    this.nextId += 1

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`MCP 请求超时：${this.name}/${method}。下一步：检查服务器是否响应`))
      }, TIMEOUT_MS)

      this.pending.set(id, { resolve, reject, timer })
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  private write(payload: unknown): void {
    this.child?.stdin?.write(`${JSON.stringify(payload)}\n`)
  }

  private consume(chunk: string): void {
    this.buffer += chunk
    for (;;) {
      const newline = this.buffer.indexOf('\n')
      if (newline === -1) return
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (line.length === 0) continue

      try {
        const message = JSON.parse(line) as { id?: number; result?: unknown; error?: { message?: string } }
        if (typeof message.id !== 'number') continue
        const pending = this.pending.get(message.id)
        if (pending === undefined) continue
        clearTimeout(pending.timer)
        this.pending.delete(message.id)
        if (message.error !== undefined) {
          pending.reject(new Error(message.error.message ?? 'MCP 调用失败'))
        } else {
          pending.resolve(message.result)
        }
      } catch {
        // 忽略非 JSON 行，服务器日志不应打断协议
      }
    }
  }

  private failAll(error?: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error ?? new Error(`MCP 服务器退出：${this.name}`))
    }
    this.pending.clear()
  }
}

export interface McpBridge {
  readonly tools: readonly ToolDescriptor[]
  call(name: string, args: Record<string, unknown>): Promise<string>
  close(): void
}

function configFile(): string {
  return process.env['XATION_MCP_FILE'] ?? path.join(xationHome(), 'mcp.json')
}

function loadServers(): Record<string, ServerConfig> {
  try {
    const parsed = JSON.parse(fs.readFileSync(configFile(), 'utf8')) as {
      servers?: Record<string, ServerConfig>
    }
    return parsed.servers ?? {}
  } catch {
    // 没有 MCP 配置就是没有外部工具
    return {}
  }
}

export async function createMcpBridge(): Promise<McpBridge> {
  const servers: Server[] = []

  await Promise.all(
    Object.entries(loadServers()).map(async ([name, config]) => {
      if (typeof config.command !== 'string' || config.command.length === 0) return
      const server = new Server(name, config)
      try {
        await server.start()
        servers.push(server)
      } catch {
        server.close()
      }
    }),
  )

  const tools = servers.flatMap((server) => server.descriptors())

  return {
    tools,
    async call(name, args) {
      const prefix = 'mcp__'
      const rest = name.slice(prefix.length)
      const separator = rest.indexOf('__')
      if (!name.startsWith(prefix) || separator === -1) {
        throw new Error(`没有这个 MCP 工具：${name}。下一步：向 list 查询可用工具`)
      }
      const serverName = rest.slice(0, separator)
      const toolName = rest.slice(separator + 2)
      const server = servers.find((entry) => entry.name === serverName && entry.has(toolName))
      if (server === undefined) {
        throw new Error(`没有这个 MCP 工具：${name}。下一步：向 list 查询可用工具`)
      }
      return server.call(toolName, args)
    },
    close() {
      for (const server of servers) server.close()
    },
  }
}
