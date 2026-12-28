import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'

import { createClient } from '../src/client.ts'
import { createReader, writeFrame } from '../src/frames.ts'

interface StubServer {
  readonly binding: { readonly address: string; readonly token: string }
  readonly sockets: net.Socket[]
  readonly requests: Array<Record<string, unknown>>
}

async function startStubServer(t: test.TestContext): Promise<StubServer> {
  const sockets: net.Socket[] = []
  const requests: Array<Record<string, unknown>> = []
  const server = net.createServer((socket) => {
    sockets.push(socket)
    const reader = createReader(socket)
    void (async () => {
      for (;;) {
        const message = await reader.next()
        if (message === null) return
        if (message['type'] === 'request') requests.push(message)
      }
    })()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  t.after(() => {
    for (const socket of sockets) socket.destroy()
    server.close()
  })
  const address = server.address()
  assert.ok(address !== null && typeof address === 'object')
  return {
    binding: { address: `tcp:127.0.0.1:${address.port}`, token: 'stub-token' },
    sockets,
    requests,
  }
}

async function until(condition: () => boolean): Promise<void> {
  while (!condition()) await new Promise<void>((resolve) => setImmediate(resolve))
}

test('stream 默认是长期订阅，不因总时长到期而超时', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stub = await startStubServer(t)
  const client = createClient('diagnostics', 'events', async () => stub.binding, () => {})
  t.after(() => client.close())

  const received: unknown[] = []
  let failed: unknown = null
  const reading = (async () => {
    try {
      for await (const value of client.stream('subscribe', { topics: ['*'] })) {
        received.push(value)
        break
      }
    } catch (error) {
      failed = error
    }
  })()
  await until(() => stub.requests.length === 1)
  t.mock.timers.tick(900_000)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(failed, null)
  assert.deepEqual(received, [])

  const request = stub.requests[0]
  const socket = stub.sockets[0]
  assert.ok(request !== undefined && socket !== undefined)
  writeFrame(socket, { type: 'stream', id: request['id'], payload: { topic: 'tool.before' } })
  writeFrame(socket, { type: 'end', id: request['id'] })
  await reading
  assert.deepEqual(received, [{ topic: 'tool.before' }])
})

test('stream 显式设置超时仍然生效', async (t) => {
  const stub = await startStubServer(t)
  const client = createClient('diagnostics', 'events', async () => stub.binding, () => {})
  t.after(() => client.close())

  await assert.rejects(async () => {
    for await (const _value of client.stream('subscribe', {}, { timeoutMs: 50 })) {
      // 服务端不回应，等待超时
    }
  }, (error: unknown) => error instanceof Error && error.name === 'TimeoutError')
})

function encodeFrame(message: Record<string, unknown>): Buffer {
  const payload = Buffer.from(JSON.stringify(message), 'utf8')
  const header = Buffer.alloc(4)
  header.writeUInt32BE(payload.length, 0)
  return Buffer.concat([header, payload])
}

test('单个读块包含大量流式帧时完整送达，不误判为背压断开', async (t) => {
  const stub = await startStubServer(t)
  const client = createClient('channel-terminal', 'chat-loop', async () => stub.binding, () => {})
  t.after(() => client.close())

  const total = 1200
  const received: string[] = []
  const reading = (async () => {
    for await (const value of client.stream('turn', { text: 'hi' })) {
      received.push(String((value as { readonly text?: unknown }).text ?? ''))
    }
  })()
  await until(() => stub.requests.length === 1)
  const request = stub.requests[0]
  const socket = stub.sockets[0]
  assert.ok(request !== undefined && socket !== undefined)
  const id = request['id']
  const frames: Buffer[] = []
  for (let index = 0; index < total; index++) {
    frames.push(encodeFrame({ type: 'stream', id, payload: { type: 'text', text: `c${index}` } }))
  }
  frames.push(encodeFrame({ type: 'end', id }))
  socket.write(Buffer.concat(frames))
  await reading
  assert.equal(received.length, total)
  assert.equal(received[0], 'c0')
  assert.equal(received[total - 1], `c${total - 1}`)
})

test('拨号失败在未发送请求前自动重试一次寻址（即使未标记 idempotent）', async (t) => {
  const stub = await startStubServer(t)
  let lookups = 0
  const client = createClient(
    'channel-terminal',
    'market',
    async () => {
      lookups += 1
      // 第一次返回一个不可达端口模拟提供者刚退休
      if (lookups === 1) return { address: 'tcp:127.0.0.1:1', token: 'stale-token' }
      return stub.binding
    },
    () => {},
  )
  t.after(() => client.close())

  const call = client.call('list', {})
  await until(() => stub.requests.length === 1)
  const request = stub.requests[0]
  const socket = stub.sockets[0]
  assert.ok(request !== undefined && socket !== undefined)
  writeFrame(socket, { type: 'response', id: request['id'], payload: { ok: true } })
  assert.deepEqual(await call, { ok: true })
  assert.equal(lookups, 2)
})
