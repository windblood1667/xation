import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

import { attachToHub, serve } from '../src/index.ts'
import type { Binding, Client } from '../src/index.ts'
import { createReader, writeFrame } from '../src/frames.ts'

async function listenTempServer(
  t: test.TestContext,
  handler: (socket: net.Socket) => void,
): Promise<{ readonly server: net.Server; readonly address: string }> {
  const server = net.createServer(handler)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  t.after(() => server.close())
  const info = server.address()
  assert.ok(info !== null && typeof info === 'object')
  return { server, address: `tcp:127.0.0.1:${info.port}` }
}

test('serve: onReady 在发送 ready 帧之前完成，且支持 binding 与 peer 直连', async (t) => {
  const events: string[] = []
  let attachedPayload: Record<string, unknown> | null = null
  let attachedClosed = false

  const hub = await listenTempServer(t, (socket) => {
    const reader = createReader(socket)
    void (async () => {
      const hello = await reader.next()
      assert.equal(hello?.['token'], 'hub-token')
      for (;;) {
        const msg = await reader.next()
        if (msg === null) {
          attachedClosed = true
          return
        }
        if (msg['type'] === 'request' && msg['method'] === 'attach') {
          attachedPayload = msg['payload'] as Record<string, unknown>
          events.push('hub:attach')
          writeFrame(socket, { type: 'stream', id: msg['id'], payload: { registered: true } })
        }
      }
    })()
  })

  const control = await listenTempServer(t, (socket) => {
    const reader = createReader(socket)
    void (async () => {
      const hello = await reader.next()
      assert.equal(hello?.['type'], 'hello')
      writeFrame(socket, {
        type: 'welcome',
        protocol: 1,
        token: 'self-token',
        method: 'resolve',
        bindings: {
          hub: { address: hub.address, token: 'hub-token' },
        },
      })
      for (;;) {
        const msg = await reader.next()
        if (msg === null) return
        if (msg['type'] === 'resolve') {
          events.push('control:premature-resolve')
        }
        if (msg['type'] === 'ready') {
          events.push('control:ready')
        }
      }
    })()
  })

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-sdk-serve-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const prevControl = process.env['XATION_CONTROL']
  const prevListen = process.env['XATION_LISTEN']
  process.env['XATION_CONTROL'] = control.address
  process.env['XATION_LISTEN'] = path.join(dir, 'self.sock')
  t.after(() => {
    if (prevControl === undefined) delete process.env['XATION_CONTROL']
    else process.env['XATION_CONTROL'] = prevControl
    if (prevListen === undefined) delete process.env['XATION_LISTEN']
    else process.env['XATION_LISTEN'] = prevListen
  })

  let capturedBinding: Binding | null = null
  const runtime = await serve({
    name: 'sample',
    version: '1.0.0',
    optionalRequires: { hub: '^1.0.0' },
    methods: {
      ping: () => 'pong',
    },
    async onReady(rt) {
      capturedBinding = rt.binding()
      events.push('onReady:start')
      await attachToHub(rt.client('hub'), { name: 'sample', binding: capturedBinding }, 'sample')
      events.push('onReady:done')
    },
  })
  t.after(() => runtime.close())

  assert.deepEqual(events.slice(0, 3), ['onReady:start', 'hub:attach', 'onReady:done'])
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.ok(events.includes('control:ready'))
  assert.ok(!events.includes('control:premature-resolve'))
  assert.deepEqual(attachedPayload, { name: 'sample', binding: capturedBinding })
  assert.ok(capturedBinding !== null)

  const peer = runtime.peer('sample', capturedBinding)
  assert.equal(await peer.call('ping', {}), 'pong')
  runtime.close()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(attachedClosed, true)
})

test('attachToHub: 未收到确认就结束时抛出带下一步的错误', async () => {
  const emptyClient: Client = {
    async call() {
      return undefined
    },
    async *stream() {
      // 不产出确认帧直接结束
    },
    close() {},
  }

  await assert.rejects(
    () => attachToHub(emptyClient, { name: 'demo' }, 'demo'),
    /注册到聚合中心失败.*下一步/,
  )
})
