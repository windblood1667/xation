import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createMcpBridge } from '../mcp.ts'
import type { McpOptions } from '../mcp.ts'

function options(config: string): McpOptions {
  return {
    workspace: process.cwd(),
    files: [{ path: config, project: false }],
    trusted: true,
  }
}

test('MCP：握手、列出工具并调用', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-mcp-'))
  const server = join(dir, 'server.mjs')
  writeFileSync(
    server,
    `
process.stdin.setEncoding('utf8')
let buffer = ''
const send = (payload) => process.stdout.write(JSON.stringify(payload) + '\\n')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  for (;;) {
    const index = buffer.indexOf('\\n')
    if (index === -1) break
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (!line) continue
    const message = JSON.parse(line)
    if (message.method === 'initialize') {
      send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fake', version: '1' } } })
    } else if (message.method === 'tools/list') {
      send({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'echo', description: '回声', inputSchema: { type: 'object' } }] } })
    } else if (message.method === 'tools/call') {
      send({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'E:' + message.params.arguments.text }] } })
    }
  }
})
`,
  )

  const config = join(dir, 'mcp.json')
  writeFileSync(
    config,
    JSON.stringify({
      servers: {
        fake: { command: process.execPath, args: [server] },
      },
    }),
  )
  process.env['XATION_MCP_FILE'] = config

  try {
    const bridge = await createMcpBridge(options(config))
    try {
      assert.deepEqual(
        bridge.tools.map((tool) => tool.name),
        ['mcp__fake__echo'],
      )
      assert.equal(await bridge.call('mcp__fake__echo', { text: '你好' }), 'E:你好')
      const info = bridge.describe()
      assert.deepEqual(info.files, [config])
      assert.deepEqual(info.configured, ['fake'])
      assert.deepEqual(info.connected, ['fake'])
      assert.deepEqual(info.tools, ['mcp__fake__echo'])
    } finally {
      bridge.close()
    }
  } finally {
    delete process.env['XATION_MCP_FILE']
    rmSync(dir, { recursive: true, force: true })
  }
})

test('MCP HTTP：JSON 与 SSE 响应都能调用', async () => {  const dir = mkdtempSync(join(tmpdir(), 'xation-mcp-http-'))
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => (body += String(chunk)))
    request.on('end', () => {
      const message = JSON.parse(body) as {
        id?: number
        method?: string
        params?: { name?: string; arguments?: { text?: string } }
      }
      if (message.method === 'initialize') {
        response.setHeader('mcp-session-id', 'session-1')
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'http', version: '1' } } }))
        return
      }
      if (message.method === 'tools/list') {
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'echo', description: '回声' }] } }))
        return
      }
      response.setHeader('content-type', 'text/event-stream')
      response.end(`data: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'HTTP:' + (message.params?.arguments?.text ?? '') }] } })}\n\n`)
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const config = join(dir, 'mcp.json')
  writeFileSync(
    config,
    JSON.stringify({ servers: { http: { url: `http://127.0.0.1:${port}/mcp` } } }),
  )
  process.env['XATION_MCP_FILE'] = config

  try {
    const bridge = await createMcpBridge(options(config))
    try {
      assert.deepEqual(bridge.tools.map((tool) => tool.name), ['mcp__http__echo'])
      assert.equal(await bridge.call('mcp__http__echo', { text: '你好' }), 'HTTP:你好')
    } finally {
      bridge.close()
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    delete process.env['XATION_MCP_FILE']
    rmSync(dir, { recursive: true, force: true })
  }
})

test('MCP：重启后重新读取配置和工具列表', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-mcp-restart-'))
  const server = join(dir, 'server.mjs')
  writeFileSync(
    server,
    `
const tool = process.argv[2] || 'echo'
process.stdin.setEncoding('utf8')
let buffer = ''
const send = (payload) => process.stdout.write(JSON.stringify(payload) + '\\n')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  for (;;) {
    const index = buffer.indexOf('\\n')
    if (index === -1) break
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (!line) continue
    const message = JSON.parse(line)
    if (message.method === 'initialize') {
      send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fake', version: '1' } } })
    } else if (message.method === 'tools/list') {
      send({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: tool, description: tool, inputSchema: { type: 'object' } }] } })
    } else if (message.method === 'tools/call') {
      send({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'E:' + tool + ':' + message.params.arguments.text }] } })
    }
  }
})
`,
  )

  const config = join(dir, 'mcp.json')
  const writeConfig = (tool: string): void => {
    writeFileSync(
      config,
      JSON.stringify({
        servers: { fake: { command: process.execPath, args: [server, tool] } },
      }),
    )
  }
  writeConfig('one')
  process.env['XATION_MCP_FILE'] = config

  try {
    const bridge = await createMcpBridge(options(config))
    try {
      assert.deepEqual(
        bridge.tools.map((tool) => tool.name),
        ['mcp__fake__one'],
      )
      assert.equal(await bridge.call('mcp__fake__one', { text: 'a' }), 'E:one:a')

      writeConfig('two')
      await bridge.restart(options(config))

      assert.deepEqual(
        bridge.tools.map((tool) => tool.name),
        ['mcp__fake__two'],
      )
      assert.equal(await bridge.call('mcp__fake__two', { text: 'b' }), 'E:two:b')
    } finally {
      bridge.close()
    }
  } finally {
    delete process.env['XATION_MCP_FILE']
    rmSync(dir, { recursive: true, force: true })
  }
})

test('MCP 配置：项目文件合并，未信任时跳过', async () => {
  const root = mkdtempSync(join(tmpdir(), 'xation-mcp-merge-'))
  const project = mkdtempSync(join(tmpdir(), 'xation-mcp-project-'))
  const server = join(root, 'server.mjs')
  writeFileSync(
    server,
    `
const tool = process.argv[2] || 'echo'
process.stdin.setEncoding('utf8')
let buffer = ''
const send = (payload) => process.stdout.write(JSON.stringify(payload) + '\\n')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  for (;;) {
    const index = buffer.indexOf('\\n')
    if (index === -1) break
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (!line) continue
    const message = JSON.parse(line)
    if (message.method === 'initialize') {
      send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fake', version: '1' } } })
    } else if (message.method === 'tools/list') {
      send({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: tool, description: tool, inputSchema: { type: 'object' } }] } })
    } else if (message.method === 'tools/call') {
      send({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'E:' + tool }] } })
    }
  }
})
`,
  )

  const globalConfig = join(root, 'global.json')
  const projectConfig = join(project, 'mcp.json')
  writeFileSync(
    globalConfig,
    JSON.stringify({
      servers: { global: { command: process.execPath, args: [server, 'one'] } },
    }),
  )
  writeFileSync(
    projectConfig,
    JSON.stringify({
      servers: { project: { command: process.execPath, args: [server, 'two'] } },
    }),
  )

  const files = [
    { path: globalConfig, project: false },
    { path: projectConfig, project: true },
  ]

  try {
    const trusted = await createMcpBridge({ workspace: project, files, trusted: true })
    try {
      assert.deepEqual(
        trusted.tools.map((tool) => tool.name).sort(),
        ['mcp__global__one', 'mcp__project__two'],
      )
    } finally {
      trusted.close()
    }

    const untrusted = await createMcpBridge({ workspace: project, files, trusted: false })
    try {
      assert.deepEqual(
        untrusted.tools.map((tool) => tool.name),
        ['mcp__global__one'],
      )
      assert.ok(untrusted.describe().warnings.some((warning) => warning.includes('未信任')))
    } finally {
      untrusted.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(project, { recursive: true, force: true })
  }
})
