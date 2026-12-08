import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import type { ToolDescriptor } from '../../contracts/tool/types.ts'
import { xationHome } from '../../sdk/src/index.ts'

interface ServerConfig {
  readonly command: string
  readonly args?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
  readonly extensions?: readonly string[]
}

interface Pending {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  readonly timer: NodeJS.Timeout
  readonly uri?: string
}

const TIMEOUT_MS = 20_000
const DIAGNOSTIC_WAIT_MS = 900

const LANGUAGE: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescriptreact',
  '.js': 'javascript',
  '.jsx': 'javascriptreact',
  '.json': 'json',
  '.md': 'markdown',
  '.py': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.css': 'css',
  '.html': 'html',
}

class Server {
  readonly name: string
  private readonly config: ServerConfig
  private child: ReturnType<typeof spawn> | null = null
  private buffer = Buffer.alloc(0)
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private readonly diagnostics = new Map<string, unknown[]>()
  private readonly opened = new Set<string>()

  constructor(name: string, config: ServerConfig) {
    this.name = name
    this.config = config
  }

  supports(file: string): boolean {
    if (this.config.extensions === undefined || this.config.extensions.length === 0) return true
    return this.config.extensions.includes(path.extname(file))
  }

  async start(): Promise<void> {
    this.child = spawn(this.config.command, [...(this.config.args ?? [])], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...(this.config.env ?? {}) },
    })
    this.child.stdout?.on('data', (chunk: Buffer) => this.consume(chunk))
    this.child.on('exit', () => this.failAll())
    this.child.on('error', () => this.failAll())

    await this.request('initialize', {
      processId: process.pid,
      rootUri: pathToFileURL(process.cwd()).href,
      capabilities: {},
      workspaceFolders: [{ uri: pathToFileURL(process.cwd()).href, name: 'workspace' }],
    })
    this.notify('initialized', {})
  }

  async diagnosticsFor(file: string): Promise<string> {
    const uri = this.open(file)
    this.diagnostics.delete(uri)
    await new Promise((resolve) => setTimeout(resolve, DIAGNOSTIC_WAIT_MS))
    const found = this.diagnostics.get(uri) ?? []
    if (found.length === 0) return `${file}：没有诊断`
    return found.map((item) => JSON.stringify(item)).join('\n')
  }

  async definition(file: string, line: number, character: number): Promise<string> {
    this.open(file)
    const result = (await this.request('textDocument/definition', {
      textDocument: { uri: pathToFileURL(path.resolve(file)).href },
      position: { line, character },
    })) as unknown

    if (result === null || result === undefined) return '没有找到定义'
    return JSON.stringify(result, null, 2)
  }

  async hover(file: string, line: number, character: number): Promise<string> {
    this.open(file)
    const result = (await this.request('textDocument/hover', {
      textDocument: { uri: pathToFileURL(path.resolve(file)).href },
      position: { line, character },
    })) as { contents?: unknown } | null

    if (result === null || result.contents === undefined) return '没有悬停信息'
    return typeof result.contents === 'string'
      ? result.contents
      : JSON.stringify(result.contents, null, 2)
  }

  close(): void {
    this.child?.kill()
    this.failAll()
  }

  private open(file: string): string {
    const absolute = path.resolve(file)
    const uri = pathToFileURL(absolute).href
    if (this.opened.has(uri)) return uri

    this.opened.add(uri)
    this.notify('textDocument/didOpen', {
      textDocument: {
        uri,
        languageId: LANGUAGE[path.extname(absolute)] ?? 'plaintext',
        version: 1,
        text: fs.readFileSync(absolute, 'utf8'),
      },
    })
    return uri
  }

  private request(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId
    this.nextId += 1

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`LSP 请求超时：${this.name}/${method}。下一步：检查语言服务器`))
      }, TIMEOUT_MS)
      this.pending.set(id, { resolve, reject, timer })
      this.send({ jsonrpc: '2.0', id, method, params })
    })
  }

  private notify(method: string, params: unknown): void {
    this.send({ jsonrpc: '2.0', method, params })
  }

  private send(payload: unknown): void {
    const body = JSON.stringify(payload)
    this.child?.stdin?.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
  }

  private consume(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk])

    for (;;) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n')
      if (headerEnd === -1) return

      const header = this.buffer.slice(0, headerEnd).toString('utf8')
      const match = /Content-Length:\s*(\d+)/i.exec(header)
      if (match === null) {
        this.buffer = this.buffer.slice(headerEnd + 4)
        continue
      }

      const length = Number(match[1])
      const start = headerEnd + 4
      if (this.buffer.length < start + length) return

      const body = this.buffer.slice(start, start + length).toString('utf8')
      this.buffer = this.buffer.slice(start + length)

      try {
        const message = JSON.parse(body) as {
          id?: number
          result?: unknown
          error?: { message?: string }
          method?: string
          params?: { uri?: string; diagnostics?: unknown[] }
        }

        if (typeof message.id === 'number') {
          const pending = this.pending.get(message.id)
          if (pending === undefined) continue
          clearTimeout(pending.timer)
          this.pending.delete(message.id)
          if (message.error !== undefined) {
            pending.reject(new Error(message.error.message ?? 'LSP 调用失败'))
          } else {
            pending.resolve(message.result)
          }
          continue
        }

        if (message.method === 'textDocument/publishDiagnostics' && message.params?.uri !== undefined) {
          this.diagnostics.set(message.params.uri, message.params.diagnostics ?? [])
        }
      } catch {
        // 忽略非 JSON 消息
      }
    }
  }

  private failAll(): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error(`LSP 服务器退出：${this.name}`))
    }
    this.pending.clear()
  }
}

export interface LspBridge {
  readonly tools: readonly ToolDescriptor[]
  diagnostics(file: string): Promise<string>
  definition(file: string, line: number, character: number): Promise<string>
  hover(file: string, line: number, character: number): Promise<string>
  close(): void
}

function configFile(): string {
  return process.env['XATION_LSP_FILE'] ?? path.join(xationHome(), 'lsp.json')
}

function loadServers(): Record<string, ServerConfig> {
  try {
    const parsed = JSON.parse(fs.readFileSync(configFile(), 'utf8')) as {
      servers?: Record<string, ServerConfig>
    }
    return parsed.servers ?? {}
  } catch {
    return {}
  }
}

async function anyServer(servers: Server[], file: string): Promise<Server> {
  const server = servers.find((entry) => entry.supports(file))
  if (server === undefined) {
    throw new Error(`没有匹配 ${path.extname(file)} 的语言服务器。下一步：在 lsp.json 里配置 extensions`)
  }
  return server
}

export async function createLspBridge(): Promise<LspBridge> {
  const servers: Server[] = []
  for (const [name, config] of Object.entries(loadServers())) {
    if (typeof config.command !== 'string' || config.command.length === 0) continue
    const server = new Server(name, config)
    try {
      await server.start()
      servers.push(server)
    } catch {
      server.close()
    }
  }

  const tools: ToolDescriptor[] =
    servers.length === 0
      ? []
      : [
          {
            name: 'lsp_diagnostics',
            kind: 'read',
            description: '读取文件的 LSP 诊断',
            parameters: {
              type: 'object',
              properties: { path: { type: 'string', description: '文件路径' } },
              required: ['path'],
            },
          },
          {
            name: 'lsp_definition',
            kind: 'read',
            description: '跳转到定义',
            parameters: {
              type: 'object',
              properties: {
                path: { type: 'string' },
                line: { type: 'number' },
                character: { type: 'number' },
              },
              required: ['path', 'line', 'character'],
            },
          },
          {
            name: 'lsp_hover',
            kind: 'read',
            description: '查看悬停信息',
            parameters: {
              type: 'object',
              properties: {
                path: { type: 'string' },
                line: { type: 'number' },
                character: { type: 'number' },
              },
              required: ['path', 'line', 'character'],
            },
          },
        ]

  return {
    tools,
    async diagnostics(file) {
      const server = await anyServer(servers, file)
      return server.diagnosticsFor(file)
    },
    async definition(file, line, character) {
      const server = await anyServer(servers, file)
      return server.definition(file, line, character)
    },
    async hover(file, line, character) {
      const server = await anyServer(servers, file)
      return server.hover(file, line, character)
    },
    close() {
      for (const server of servers) server.close()
    },
  }
}
