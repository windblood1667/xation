import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

import { createReader, writeFrame } from './frames.ts'
import type { Message } from './frames.ts'
import { connectEndpoint, dial, listenOn, localAddress, removeSocket } from './net.ts'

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
}

export interface Client {
  call(method: string, payload?: unknown): Promise<unknown>
  stream(method: string, payload?: unknown, options?: { signal?: AbortSignal }): AsyncIterable<unknown>
  close(): void
}

export interface Runtime {
  client(capability: string): Client
  has(capability: string): boolean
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
    const reader = createReader(socket)

    void reader.next().then((hello) => {
      if (hello === null || hello['type'] !== 'connect' || hello['token'] !== token.current) {
        socket.destroy()
        return
      }
      handleConnection(socket, reader, definition)
    })
  })

  await listenOn(server, address)

  const control = await connectEndpoint(process.env['XATION_CONTROL'] ?? '')
  const controlReader = createReader(control)

  writeFrame(control, {
    type: 'hello',
    protocol: 1,
    name: definition.name,
    version: definition.version,
    provides: definition.provides ?? {},
    requires: definition.requires ?? {},
    optionalRequires: definition.optionalRequires ?? {},
    listen: address,
  })

  const welcome = await controlReader.next()
  if (welcome === null) throw new Error('宿主没有回应握手。下一步：检查内核版本')

  token.current = String(welcome['token'] ?? '')
  const bindings = (welcome['bindings'] ?? {}) as Record<string, Binding>
  const clients: Client[] = []

  function close(): void {
    for (const client of clients) client.close()
    control.destroy()
    server.close()
    removeSocket(address)
  }

  void (async () => {
    for (;;) {
      const message = await controlReader.next()
      if (message === null) break
      if (message['type'] === 'shutdown') {
        close()
        process.exit(0)
      }
    }
  })()

  return {
    client(capability) {
      const binding = bindings[capability]
      if (binding === undefined) {
        throw new Error(`没有绑定到能力 ${capability}。下一步：检查清单里的 requires`)
      }
      const client = createClient(binding)
      clients.push(client)
      return client
    },
    has(capability) {
      return bindings[capability] !== undefined
    },
    close,
  }
}

function handleConnection(
  socket: net.Socket,
  reader: ReturnType<typeof createReader>,
  definition: PluginDefinition,
): void {
  const inflight = new Map<string, AbortController>()

  void (async () => {
    for (;;) {
      const message = await reader.next()
      if (message === null) break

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

      const controller = new AbortController()
      inflight.set(id, controller)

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
            }
            writeFrame(socket, { type: 'end', id })
          } else {
            writeFrame(socket, { type: 'response', id, payload: result })
          }
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error)
          writeFrame(socket, { type: 'error', id, reason })
        } finally {
          inflight.delete(id)
        }
      })()
    }
  })()
}

function createClient(binding: Binding): Client {
  let socket: net.Socket | null = null
  let reader: ReturnType<typeof createReader> | null = null
  let nextId = 1

  const pending = new Map<
    string,
    {
      resolve: (value: unknown) => void
      reject: (error: Error) => void
      push?: (value: unknown) => void
      end?: () => void
    }
  >()

  async function ensure(): Promise<void> {
    if (socket !== null) return

    const active = await dial(binding.address)
    socket = active
    reader = createReader(active)
    writeFrame(active, { type: 'connect', token: binding.token })

    const disconnect = (): void => {
      if (socket !== active) return
      socket = null
      reader = null
      const entries = [...pending.values()]
      pending.clear()
      for (const entry of entries) {
        entry.reject(new Error('与插件的连接已断开。下一步：稍后重试；如果插件正在重载，请等它完成'))
      }
    }

    active.on('error', disconnect)
    active.on('close', disconnect)

    void (async () => {
      for (;;) {
        const message = await reader?.next()
        if (message === null || message === undefined) break

        const id = String(message['id'] ?? '')
        const entry = pending.get(id)
        if (entry === undefined) continue

        switch (message['type']) {
          case 'stream':
            entry.push?.(message['payload'])
            break
          case 'end':
            entry.end?.()
            pending.delete(id)
            break
          case 'response':
            entry.resolve(message['payload'])
            pending.delete(id)
            break
          case 'error':
            entry.reject(new Error(String(message['reason'] ?? '对端报错')))
            pending.delete(id)
            break
        }
      }
    })()
  }

  return {
    async call(method, payload) {
      await ensure()
      const id = String(nextId++)

      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject })
        writeFrame(socket as net.Socket, { type: 'request', id, method, payload })
      })
    },

    stream(method, payload, options) {
      return {
        async *[Symbol.asyncIterator]() {
          await ensure()
          const id = String(nextId++)

          const queue: unknown[] = []
          let finished = false
          let failure: Error | null = null
          let wake: (() => void) | null = null

          const notify = (): void => {
            wake?.()
            wake = null
          }

          pending.set(id, {
            resolve: () => undefined,
            reject: (error) => {
              failure = error
              finished = true
              notify()
            },
            push: (value) => {
              queue.push(value)
              notify()
            },
            end: () => {
              finished = true
              notify()
            },
          })

          const onAbort = (): void => {
            if (finished) return
            writeFrame(socket as net.Socket, { type: 'cancel', id })
            finished = true
            notify()
          }

          options?.signal?.addEventListener('abort', onAbort, { once: true })

          writeFrame(socket as net.Socket, { type: 'request', id, method, payload })

          try {
            for (;;) {
              const next = queue.shift()
              if (next !== undefined) {
                yield next
                continue
              }
              if (failure !== null) throw failure
              if (finished) return
              await new Promise<void>((resolve) => {
                wake = resolve
              })
            }
          } finally {
            options?.signal?.removeEventListener('abort', onAbort)
          }
        },
      }
    },

    close() {
      socket?.destroy()
      socket = null
    },
  }
}
