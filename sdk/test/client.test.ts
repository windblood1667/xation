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
