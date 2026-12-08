import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createMcpBridge } from '../mcp.ts'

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
    const bridge = await createMcpBridge()
    try {
      assert.deepEqual(
        bridge.tools.map((tool) => tool.name),
        ['mcp__fake__echo'],
      )
      assert.equal(await bridge.call('mcp__fake__echo', { text: '你好' }), 'E:你好')
    } finally {
      bridge.close()
    }
  } finally {
    delete process.env['XATION_MCP_FILE']
    rmSync(dir, { recursive: true, force: true })
  }
})
