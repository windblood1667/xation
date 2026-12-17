import type { Readable, Writable } from 'node:stream'

const MAX_FRAME = 16 * 1024 * 1024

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

  function deliver(message: Message): void {
    const waiter = waiters.shift()
    if (waiter === undefined) {
      if (queue.length >= 512) return fail('BackpressureError')
      queue.push(message)
      if (queue.length >= 64) stream.pause()
    } else {
      waiter(message)
    }
  }

  stream.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk])

    for (;;) {
      if (buffer.length < 4) break

      const size = buffer.readUInt32BE(0)
      if (size > MAX_FRAME) return fail('ProtocolError')
      if (buffer.length < 4 + size) break

      const text = buffer.subarray(4, 4 + size).toString('utf8')
      buffer = buffer.subarray(4 + size)

      try {
        const parsed: unknown = JSON.parse(text)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fail('ProtocolError')
        deliver(parsed as Message)
      } catch {
        return fail('ProtocolError')
      }
    }
  })

  stream.on('close', () => {
    ended = true
    while (waiters.length) waiters.shift()?.(null)
  })
  stream.on('end', () => {
    ended = true
    while (waiters.length > 0) waiters.shift()?.(null)
  })

  stream.on('error', () => {
    ended = true
    while (waiters.length > 0) waiters.shift()?.(null)
  })

  return {
    get failure() { return failure },
    next() {
      if (queue.length < 32 && stream.isPaused()) stream.resume()
      const queued = queue.shift()
      if (queued !== undefined) return Promise.resolve(queued)
      if (ended) return Promise.resolve(null)
      return new Promise((resolve) => waiters.push(resolve))
    },
  }
}
