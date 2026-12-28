import { once } from 'node:events'
import { createClient } from './client.ts'
export { PluginCallError } from './client.ts'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

import { createReader, writeFrame } from './frames.ts'
import type { Message } from './frames.ts'
import { connectEndpoint, listenOn, localAddress, removeSocket } from './net.ts'

export function xationHome(): string {
  return process.env['XATION_HOME'] ?? path.join(os.homedir(), '.xation')
}

export interface Binding {
  readonly address: string
  readonly token: string
}

export interface CallContext {
  readonly signal: AbortSignal
  readonly peer: string
}

export type Handler = (payload: unknown, context: CallContext) => unknown

export interface PluginDefinition {
  readonly name: string
  readonly version: string
  readonly provides?: Record<string, string>
  readonly requires?: Record<string, string>
  readonly optionalRequires?: Record<string, string>
  readonly methods: Record<string, Handler>
  readonly onReady?: (runtime: Runtime) => Promise<void> | void
}

export interface Client {
  call(method: string, payload?: unknown, options?: CallOptions): Promise<unknown>
  stream(method: string, payload?: unknown, options?: CallOptions): AsyncIterable<unknown>
  close(): void
}

export interface CallOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  readonly idempotent?: boolean
}

export interface Runtime {
  client(capability: string): Client
  peer(contract: string, binding: Binding): Client
  binding(): Binding
  has(capability: string): boolean
  available(capability: string, signal?: AbortSignal): Promise<boolean>
  close(): void
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Symbol.asyncIterator in (value as Record<PropertyKey, unknown>)
  )
}

export async function serve(definition: PluginDefinition): Promise<Runtime> {
  const address = process.env['XATION_LISTEN'] ?? localAddress(definition.name)
  const token = { current: process.env['XATION_TOKEN'] ?? '' }

  const server = net.createServer((socket) => {
    socket.setTimeout(5000, () => socket.destroy())
    const reader = createReader(socket)

    void reader.next().then((hello) => {
      if (!token.current || hello === null || hello['type'] !== 'connect' || hello['token'] !== token.current) {
        socket.destroy()
        return
      }
      socket.setTimeout(0)
      handleConnection(socket, reader, definition, activity)
    })
  })

  await listenOn(server, address)

  const control = await connectEndpoint(process.env['XATION_CONTROL'] ?? '')
  const controlReader = createReader(control)

  writeFrame(control, {
    type: 'hello',
    method: 'resolve',
    protocol: 1,
    name: definition.name,
    version: definition.version,
    provides: definition.provides ?? {},
    requires: definition.requires ?? {},
    optionalRequires: definition.optionalRequires ?? {},
    listen: address,
  })

  control.setTimeout(5000, () => control.destroy())
  const welcome = await controlReader.next()
  control.setTimeout(0)
  if (!welcome || welcome['type'] !== 'welcome' || !welcome['token']) throw new Error('宿主没有回应握手。下一步：检查内核版本')

  token.current = String(welcome['token'] ?? '')
  const bindings = (welcome['bindings'] ?? {}) as Record<string, Binding>
  const rawIdleRetire = Number(welcome['idleRetireMs'] ?? 0)
  const idleRetireMs = Number.isFinite(rawIdleRetire) && rawIdleRetire > 0 ? Math.floor(rawIdleRetire) : 0
  const clients = new Map<string, Client>()
  const peerClients = new Set<Client>()
  const queries = new Map<string, (reply: Message | null) => void>()
  const discovery = welcome['method'] === 'resolve'
  let seq = 0
  let closed = false
  let readySent = false
  let activeCalls = 0
  let idleTimer: ReturnType<typeof setTimeout> | null = null

  function clearIdleTimer(): void {
    if (idleTimer !== null) {
      clearTimeout(idleTimer)
      idleTimer = null
    }
  }

  function armIdleTimer(): void {
    clearIdleTimer()
    if (idleRetireMs <= 0 || !readySent || closed || activeCalls > 0) return
    idleTimer = setTimeout(() => {
      idleTimer = null
      if (closed || !readySent || activeCalls > 0) return
      writeFrame(control, { type: 'idle' })
      armIdleTimer()
    }, idleRetireMs)
    idleTimer.unref()
  }

  const activity: ActivityTracker = {
    enter() {
      activeCalls += 1
      clearIdleTimer()
    },
    leave() {
      activeCalls = Math.max(0, activeCalls - 1)
      if (activeCalls === 0) armIdleTimer()
    },
  }

  async function lookup(name: string, signal?: AbortSignal): Promise<Binding | undefined> {
    signal?.throwIfAborted()
    const cached = bindings[name]
    if (!discovery) return cached?.address ? cached : undefined
    if (!readySent && cached?.address) return cached
    if (closed || queries.size >= 256) throw new Error('宿主查询不可用。下一步：检查进程状态')
    const id = String(++seq)
    let resolve!: (reply: Message | null) => void
    const promise = new Promise<Message | null>((next) => { resolve = next })
    const cancel = () => resolve(null)
    const timer = setTimeout(cancel, 12_000)
    queries.set(id, resolve)
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      writeFrame(control, { type: 'resolve', id, name })
      const response = await promise
      signal?.throwIfAborted()
      if (!response) throw new Error(`宿主查询 ${name} 超时或断开。下一步：检查宿主状态`)
      const next = response['bindings'] as Record<string, Binding> | undefined
      const found = next?.[name]
      return found?.address ? found : undefined
    } finally {
      clearTimeout(timer)
      queries.delete(id)
      signal?.removeEventListener('abort', cancel)
    }
  }

  function close(): void {
    if (closed) return
    closed = true
    clearIdleTimer()
    for (const resolve of queries.values()) resolve(null)
    for (const client of clients.values()) client.close()
    for (const peerClient of peerClients) peerClient.close()
    peerClients.clear()
    control.destroy()
    server.close()
    removeSocket(address)
  }

  let auditSink: Client | undefined
  function audit(endpoint: Client | undefined, event: Record<string, unknown>): void {
    if (!closed && auditSink && auditSink !== endpoint) {
      void auditSink.call('publish', { topic: 'rpc.lifecycle', payload: event }, { timeoutMs: 1500 })
        .catch(() => process.stderr.write('调用审计投递失败。下一步：检查事件插件\n'))
    }
  }

  function client(capability: string): Client {
    const cached = clients.get(capability)
    if (cached) return cached
    if (!bindings[capability] && !definition.optionalRequires?.[capability]) {
      throw new Error(`没有绑定到能力 ${capability}。下一步：检查清单里的 requires`)
    }
    const endpoint = createClient(definition.name, capability, signal => lookup(capability, signal), event => {
      audit(endpoint, event)
    })
    clients.set(capability, endpoint)
    return endpoint
  }

  function peer(contract: string, target: Binding): Client {
    const endpoint = createClient(definition.name, contract, async () => target, event => {
      audit(endpoint, event)
    })
    peerClients.add(endpoint)
    return endpoint
  }

  if (definition.requires?.['events']) auditSink = client('events')

  const runtime: Runtime = {
    client,
    peer,
    binding: () => ({ address, token: token.current }),
    has: name => Boolean(bindings[name]),
    available: async (name, signal) => Boolean(await lookup(name, signal)),
    close,
  }

  void (async () => {
    for (;;) {
      const message = await controlReader.next()
      if (!message || message['type'] === 'shutdown') {
        if (closed) return
        close()
        process.exit(message ? 0 : 1)
      }
      if (message['type'] === 'resolved') queries.get(String(message['id']))?.(message)
    }
  })()

  if (definition.onReady !== undefined) {
    try {
      await definition.onReady(runtime)
    } catch (error) {
      close()
      throw error
    }
  }

  readySent = true
  if (discovery) writeFrame(control, { type: 'ready' })
  armIdleTimer()

  return runtime
}

export async function attachToHub(
  client: Client,
  payload: Record<string, unknown>,
  label: string,
): Promise<void> {
  const stream = client.stream('attach', payload, { timeoutMs: 0 })
  const iterator = stream[Symbol.asyncIterator]()
  const first = await iterator.next()
  if (first.done) {
    throw new Error(`${label} 注册到聚合中心失败。下一步：检查聚合插件状态`)
  }

  void (async () => {
    try {
      while (!(await iterator.next()).done) {
        // 保持长连接在线，服务端据此感知提供者存活
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      process.stderr.write(
        `${label} 聚合连接中断：${error instanceof Error ? error.message : String(error)}\n`,
      )
    }
  })()
}

interface ActivityTracker {
  enter(): void
  leave(): void
}

function handleConnection(
  socket: net.Socket,
  reader: ReturnType<typeof createReader>,
  definition: PluginDefinition,
  activity: ActivityTracker,
): void {
  const inflight = new Map<string, AbortController>()

  void (async () => {
    for (;;) {
      const message = await reader.next()
      if (message === null) {
        for (const controller of inflight.values()) controller.abort()
        break
      }

      const id = String(message['id'] ?? '')

      if (message['type'] === 'cancel') {
        inflight.get(id)?.abort()
        continue
      }

      if (message['type'] !== 'request') continue

      const handler = definition.methods[String(message['method'] ?? '')]
      if (handler === undefined) {
        writeFrame(socket, { type: 'error', id, reason: '没有这个方法' })
        continue
      }

      if (inflight.size >= 128) {
        writeFrame(socket, { type: 'error', id, kind: 'BackpressureError', reason: '请求过多' })
        continue
      }
      const controller = new AbortController()
      inflight.set(id, controller)
      activity.enter()

      void (async () => {
        try {
          const result = await handler(message['payload'], {
            signal: controller.signal,
            peer: '',
          })

          if (isAsyncIterable(result)) {
            for await (const chunk of result) {
              if (controller.signal.aborted) break
              writeFrame(socket, { type: 'stream', id, payload: chunk })
              if (socket.writableNeedDrain) await once(socket, 'drain', { signal: controller.signal })
            }
            writeFrame(socket, { type: 'end', id })
          } else {
            writeFrame(socket, { type: 'response', id, payload: result })
          }
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error)
          if (!socket.destroyed) writeFrame(socket, { type: 'error', id, kind: error instanceof Error ? error.name : 'PluginError', reason: reason.slice(0, 2000) })
        } finally {
          inflight.delete(id)
          activity.leave()
        }
      })()
    }
  })()
}
