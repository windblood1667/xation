import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { createLspBridge } from '../lsp.ts'

test('LSP：初始化、诊断、定义、悬停', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-lsp-'))
  const file = join(dir, 'demo.ts')
  writeFileSync(file, 'const answer = 42\n')
  const server = join(dir, 'server.mjs')
  writeFileSync(
    server,
    `
const send = (payload) => {
  const body = JSON.stringify(payload)
  process.stdout.write('Content-Length: ' + Buffer.byteLength(body) + '\\r\\n\\r\\n' + body)
}
const notify = (method, params) => send({ jsonrpc: '2.0', method, params })
let buffer = Buffer.alloc(0)
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const end = buffer.indexOf('\\r\\n\\r\\n')
    if (end === -1) return
    const header = buffer.slice(0, end).toString('utf8')
    const match = /Content-Length:\\s*(\\d+)/i.exec(header)
    if (!match) return
    const length = Number(match[1])
    const start = end + 4
    if (buffer.length < start + length) return
    const body = JSON.parse(buffer.slice(start, start + length).toString('utf8'))
    buffer = buffer.slice(start + length)
    if (body.method === 'initialize') {
      send({ jsonrpc: '2.0', id: body.id, result: { capabilities: {} } })
    } else if (body.method === 'textDocument/didOpen') {
      notify('textDocument/publishDiagnostics', {
        uri: body.params.textDocument.uri,
        diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } }, message: '示例诊断' }],
      })
    } else if (body.method === 'textDocument/definition') {
      send({ jsonrpc: '2.0', id: body.id, result: [{ uri: body.params.textDocument.uri, range: { start: { line: 0, character: 6 }, end: { line: 0, character: 12 } } }] })
    } else if (body.method === 'textDocument/hover') {
      send({ jsonrpc: '2.0', id: body.id, result: { contents: 'HOVER-INFO' } })
    } else if (body.method === 'textDocument/references') {
      send({ jsonrpc: '2.0', id: body.id, result: [{ uri: body.params.textDocument.uri, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } } }] })
    } else if (body.method === 'textDocument/rename') {
      send({ jsonrpc: '2.0', id: body.id, result: { changes: { [body.params.textDocument.uri]: [{ range: { start: { line: 0, character: 6 }, end: { line: 0, character: 12 } }, newText: body.params.newName }] } } })
    }
  }
})
`,
  )

  const config = join(dir, 'lsp.json')
  writeFileSync(
    config,
    JSON.stringify({
      servers: {
        fake: { command: process.execPath, args: [server], extensions: ['.ts'] },
      },
    }),
  )
  process.env['XATION_LSP_FILE'] = config

  try {
    const bridge = await createLspBridge(dir)
    try {
      assert.ok(bridge.tools.some((tool) => tool.name === 'lsp_diagnostics'))
      assert.match(await bridge.diagnostics(file), /示例诊断/)
      assert.match(await bridge.definition(file, 0, 8), /demo\.ts|file:/)
      assert.equal(await bridge.hover(file, 0, 8), 'HOVER-INFO')
      assert.match(await bridge.references(file, 0, 8), /demo\.ts|file:/)
      assert.match(await bridge.rename(file, 0, 8, 'renamed'), /1 个文件/)
      assert.equal(readFileSync(file, 'utf8').includes('renamed'), true)
    } finally {
      bridge.close()
    }
  } finally {
    delete process.env['XATION_LSP_FILE']
    rmSync(dir, { recursive: true, force: true })
  }
})
