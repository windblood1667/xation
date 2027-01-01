import { spawn } from 'node:child_process'
import fs from 'node:fs'

import type { ToolDescriptor } from './contracts/tool/types.ts'
import { resolveOAuthHeader } from './oauth.ts'
import type { McpOAuthConfig } from './oauth.ts'

interface ServerConfig {
  readonly command?: string
  readonly args?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
  readonly url?: string
  readonly headers?: Readonly<Record<string, string>>
  readonly oauth?: McpOAuthConfig
}

export interface McpConfigFile {
  readonly path: string
  readonly project: boolean
}

export interface McpOptions {
  readonly workspace: string
  readonly files: readonly McpConfigFile[]
  readonly trusted: boolean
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
  private sessionId = ''

  constructor(name: string, config: ServerConfig) {
    this.name = name
    this.config = config
  }

  async start(): Promise<void> {
    if (this.config.url !== undefined && this.config.url.length > 0) {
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
      return
    }

    const command = this.config.command
    if (command === undefined || command.length === 0) {
      throw new Error(`MCP 服务器 ${this.name} 缺少 command 或 url`)
    }

    this.child = spawn(command, [...(this.config.args ?? [])], {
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
    if (this.http()) {
      void this.httpPost({ jsonrpc: '2.0', method, params }).catch(() => undefined)
      return
    }
    this.write({ jsonrpc: '2.0', method, params })
  }

  private request(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId
    this.nextId += 1

    if (this.http()) {
      return this.httpPost({ jsonrpc: '2.0', id, method, params }, id)
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`MCP 请求超时：${this.name}/${method}`))
      }, TIMEOUT_MS)

      this.pending.set(id, { resolve, reject, timer })
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  private http(): boolean {
    return this.config.url !== undefined && this.config.url.length > 0
  }

  private async httpPost(payload: unknown, id?: number): Promise<unknown> {
    const url = this.config.url ?? ''
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)

    try {
      const oauthHeader =
        this.config.oauth !== undefined
          ? await resolveOAuthHeader(this.name, this.config.oauth, { signal: controller.signal })
          : undefined
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(this.sessionId.length > 0 ? { 'mcp-session-id': this.sessionId } : {}),
          ...(oauthHeader !== undefined ? { authorization: oauthHeader } : {}),
          ...(this.config.headers ?? {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })

      const session = response.headers.get('mcp-session-id')
      if (session !== null && session.length > 0) this.sessionId = session

      if (!response.ok) {
        throw new Error(`MCP HTTP ${response.status}：${(await response.text()).slice(0, 200)}`)
      }
      if (id === undefined) return null

      const type = response.headers.get('content-type') ?? ''
      if (type.includes('text/event-stream')) {
        const text = await response.text()
        for (const line of text.split('\n')) {
          if (!line.startsWith('data:')) continue
          try {
            const message = JSON.parse(line.slice(5).trim()) as {
              id?: number
              result?: unknown
              error?: { message?: string }
            }
            if (message.id !== id) continue
            if (message.error !== undefined) throw new Error(`${message.error.message ?? 'MCP 调用失败'}`)
            return message.result
          } catch (error) {
            if (error instanceof SyntaxError) continue
            throw error
          }
        }
        throw new Error(`MCP SSE 没有返回请求 ${id} 的结果`)
      }

      const message = (await response.json()) as {
        id?: number
        result?: unknown
        error?: { message?: string }
      }
      if (message.error !== undefined) throw new Error(`${message.error.message ?? 'MCP 调用失败'}`)
      return message.result
    } finally {
      clearTimeout(timer)
    }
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
  restart(options: McpOptions): Promise<void>
  describe(): {
    readonly files: readonly string[]
    readonly configured: readonly string[]
    readonly connected: readonly string[]
    readonly tools: readonly string[]
    readonly warnings: readonly string[]
  }
  close(): void
}

function loadConfig(options: McpOptions): {
  servers: Record<string, ServerConfig>
  warnings: string[]
  files: string[]
} {
  const servers: Record<string, ServerConfig> = {}
  const warnings: string[] = []
  const files: string[] = []

  for (const file of options.files) {
    if (!fs.existsSync(file.path)) continue
    if (file.project && !options.trusted) {
      warnings.push(`跳过项目 MCP 配置 ${file.path}：目录未信任`)
      continue
    }

    try {
      const parsed = JSON.parse(fs.readFileSync(file.path, 'utf8')) as { servers?: unknown }
      if (parsed.servers === null || typeof parsed.servers !== 'object') {
        warnings.push(`MCP 配置没有 servers：${file.path}`)
        continue
      }
      Object.assign(servers, parsed.servers as Record<string, ServerConfig>)
      files.push(file.path)
    } catch (error) {
      warnings.push(
        `MCP 配置损坏：${file.path}（${error instanceof Error ? error.message : String(error)}）`,
      )
    }
  }

  return { servers, warnings, files }
}

export async function createMcpBridge(options: McpOptions): Promise<McpBridge> {
  const servers: Server[] = []
  const tools: ToolDescriptor[] = []
  let warnings: string[] = []
  let loadedFiles: string[] = []
  let serverNames: string[] = []

  async function startAll(current: McpOptions): Promise<void> {
    const loaded = loadConfig(current)
    warnings = loaded.warnings
    loadedFiles = loaded.files
    serverNames = Object.keys(loaded.servers)

    await Promise.all(
      Object.entries(loaded.servers).map(async ([name, config]) => {
        const command = config.command
        const url = config.url
        const hasCommand = typeof command === 'string' && command.length > 0
        const hasUrl = typeof url === 'string' && url.length > 0
        if (!hasCommand && !hasUrl) return
        const server = new Server(name, config)
        try {
          await server.start()
          servers.push(server)
        } catch {
          server.close()
        }
      }),
    )
  }

  function rebuildTools(): void {
    tools.length = 0
    tools.push(...servers.flatMap((server) => server.descriptors()))
  }

  await startAll(options)
  rebuildTools()

  return {
    tools,
    async call(name, args) {
      const prefix = 'mcp__'
      const rest = name.slice(prefix.length)
      const separator = rest.indexOf('__')
      if (!name.startsWith(prefix) || separator === -1) {
        throw new Error(`没有这个 MCP 工具：${name}`)
      }
      const serverName = rest.slice(0, separator)
      const toolName = rest.slice(separator + 2)
      const server = servers.find((entry) => entry.name === serverName && entry.has(toolName))
      if (server === undefined) {
        throw new Error(`没有这个 MCP 工具：${name}`)
      }
      return server.call(toolName, args)
    },
    async restart(next) {
      for (const server of servers) server.close()
      servers.length = 0
      tools.length = 0
      await startAll(next)
      rebuildTools()
    },
    describe() {
      return {
        files: loadedFiles,
        configured: serverNames,
        connected: servers.map((server) => server.name),
        tools: tools.map((tool) => tool.name),
        warnings,
      }
    },
    close() {
      for (const server of servers) server.close()
    },
  }
}
