import type { Readable, Writable } from 'node:stream'

const MAX_FRAME = 16 * 1024 * 1024
// 一次底层读块可能带上百个流式帧；队列到高水位只暂停解析与读取，不把突发判为故障。
const PAUSE_AT = 64
const RESUME_AT = 32

export type Message = Record<string, unknown>

export function writeFrame(stream: Writable, message: Message): void {
  const payload = Buffer.from(JSON.stringify(message), 'utf8')
  if (payload.length > MAX_FRAME) {
    throw new Error('消息太大。下一步：拆成多条消息')
  }

  const header = Buffer.alloc(4)
  header.writeUInt32BE(payload.length, 0)
  stream.write(Buffer.concat([header, payload]))
}

export interface Reader {
  readonly failure: string | undefined
  next(): Promise<Message | null>
}

export function createReader(stream: Readable): Reader {
  let buffer = Buffer.alloc(0)
  const queue: Message[] = []
  const waiters: Array<(message: Message | null) => void> = []
  let ended = false
  let failure: string | undefined
  function fail(kind: string): void {
    failure = kind
    stream.destroy()
  }

  function pump(): void {
    while (queue.length < PAUSE_AT) {
      if (buffer.length < 4) return

      const size = buffer.readUInt32BE(0)
      if (size > MAX_FRAME) return fail('ProtocolError')
      if (buffer.length < 4 + size) return

      const text = buffer.subarray(4, 4 + size).toString('utf8')
      buffer = buffer.subarray(4 + size)

      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        return fail('ProtocolError')
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fail('ProtocolError')

      const waiter = waiters.shift()
      if (waiter === undefined) queue.push(parsed as Message)
      else waiter(parsed as Message)
    }
    // 达到高水位后剩余字节留在缓冲里，等 next() 消费到低水位再继续解析并恢复读取。
    stream.pause()
  }

  function finish(): void {
    ended = true
    while (waiters.length > 0) waiters.shift()?.(null)
  }

  stream.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk])
    pump()
  })
  stream.on('close', finish)
  stream.on('end', finish)
  stream.on('error', finish)

  return {
    get failure() { return failure },
    next() {
      if (queue.length < RESUME_AT) {
        pump()
        if (queue.length < PAUSE_AT && stream.isPaused()) stream.resume()
      }
      const queued = queue.shift()
      if (queued !== undefined) return Promise.resolve(queued)
      if (ended) return Promise.resolve(null)
      return new Promise((resolve) => waiters.push(resolve))
    },
  }
}
