import type { Socket } from 'node:net'
import { randomUUID } from 'node:crypto'
import { createReader, writeFrame } from './frames.ts'
import { dial } from './net.ts'
import type { Binding, Client, CallOptions } from './index.ts'

export class PluginCallError extends Error {
  readonly kind: string
  readonly plugin: string
  readonly contract: string
  readonly traceId: string

  constructor(kind: string, plugin: string, contract: string, traceId: string, detail: string) {
    super(`${plugin} → ${contract}：${detail}。下一步：检查插件状态或手动恢复`)
    this.name = this.kind = kind
    this.plugin = plugin
    this.contract = contract
    this.traceId = traceId
  }
}

export function createClient(
  plugin: string,
  contract: string,
  lookup: (signal: AbortSignal) => Promise<Binding | undefined>,
  record: (event: Record<string, unknown>) => void,
): Client {
  const running = new Set<AbortController>()
  let closed = false

  // 每次调用固定到一个实例。端点变化只影响下一次调用，不重放已发送的写入。
  async function* request(method: string, payload: unknown, stream: boolean, options: CallOptions = {}) {
    const id = randomUUID()
    const started = Date.now()
    const failure = (kind: string, detail: string) => new PluginCallError(kind, plugin, contract, id, detail)
    const audit = (result: string) => record({ plugin, contract, method, traceId: id, ms: Date.now() - started, result })
    if (closed) throw failure('StaleHandleError', '调用端已关闭')
    if (running.size >= 128) throw failure('BackpressureError', '并发调用超过上限')
    const controller = new AbortController()
    const signal = controller.signal
    const cancel = () => controller.abort(new DOMException('已取消', 'AbortError'))
    // 普通调用默认 135 秒；流是长期订阅（例如事件订阅），只受调用方取消和连接断开约束。
    const timeout = options.timeoutMs ?? (stream ? 0 : 135_000)
    const timer = timeout > 0
      ? setTimeout(() => controller.abort(failure('TimeoutError', `请求超时（${timeout} 毫秒）`)), timeout)
      : null
    let socket: Socket | undefined
    let bindingToken = ''
    let sent = false
    let complete = false
    let result = 'cancelled'
    const stop = () => {
      if (socket && !socket.destroyed && sent) writeFrame(socket, { type: 'cancel', id })
      socket?.destroy()
    }
    running.add(controller)
    signal.addEventListener('abort', stop, { once: true })
    options.signal?.addEventListener('abort', cancel, { once: true })
    if (options.signal?.aborted) cancel()
    audit('started')
    try {
      for (let attempt = 0; ; attempt++) {
        signal.throwIfAborted()
        const binding = await lookup(signal)
        signal.throwIfAborted()
        if (!binding) throw failure('StaleHandleError', '提供者已失效')
        try {
          bindingToken = binding.token
          socket = await dial(binding.address, undefined, signal)
          break
        } catch (error) {
          signal.throwIfAborted()
          if (attempt || !options.idempotent) throw failure('DisconnectedError', '连接失败')
          audit('reconnecting')
        }
      }
      signal.throwIfAborted()
      const reader = createReader(socket)
      writeFrame(socket, { type: 'connect', token: bindingToken })
      writeFrame(socket, { type: 'request', id, method, payload })
      sent = true
      for (;;) {
        const frame = await reader.next()
        signal.throwIfAborted()
        if (!frame) throw failure(reader.failure ?? 'DisconnectedError', '未收到完整回应')
        if (frame['id'] !== id) throw failure('ProtocolError', '响应标识不符')
        const type = frame['type']
        if (type === 'error') throw failure(String(frame['kind'] ?? 'PluginError'), String(frame['reason'] ?? '调用失败'))
        if (stream && type === 'stream') {
          yield frame['payload']
          continue
        }
        if (stream ? type !== 'end' : type !== 'response') throw failure('ProtocolError', '响应类型不符')
        complete = true
        result = 'success'
        if (!stream) yield frame['payload']
        return
      }
    } catch (error) {
      const cause: unknown = signal.aborted ? signal.reason : error
      result = cause instanceof Error ? cause.name : 'PluginError'
      if (result === 'AbortError') {
        result = 'cancelled'
        if (stream) return
      }
      throw cause
    } finally {
      if (timer !== null) clearTimeout(timer)
      running.delete(controller)
      options.signal?.removeEventListener('abort', cancel)
      signal.removeEventListener('abort', stop)
      if (!complete) stop()
      else socket?.end()
      audit(result)
    }
  }

  return {
    async call(method, payload, options) {
      for await (const value of request(method, payload, false, options)) return value
      return undefined
    },
    stream: (method, payload, options) => request(method, payload, true, options),
    close() {
      closed = true
      for (const controller of running) controller.abort()
    },
  }
}
