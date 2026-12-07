import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

export function writeFrame(stream, message) {
  const payload = Buffer.from(JSON.stringify(message), 'utf8')
  const header = Buffer.alloc(4)
  header.writeUInt32BE(payload.length, 0)
  stream.write(Buffer.concat([header, payload]))
}

export function createReader(stream) {
  let buffer = Buffer.alloc(0)
  const queue = []
  const waiters = []
  let ended = false

  function deliver(message) {
    const waiter = waiters.shift()
    if (waiter) {
      waiter(message)
    } else {
      queue.push(message)
    }
  }

  stream.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk])

    for (;;) {
      if (buffer.length < 4) break

      const size = buffer.readUInt32BE(0)
      if (buffer.length < 4 + size) break

      const message = JSON.parse(buffer.subarray(4, 4 + size).toString('utf8'))
      buffer = buffer.subarray(4 + size)
      deliver(message)
    }
  })

  stream.on('end', () => {
    ended = true
    while (waiters.length > 0) {
      waiters.shift()(null)
    }
  })

  stream.on('error', () => {
    ended = true
  })

  return {
    next() {
      if (queue.length > 0) return Promise.resolve(queue.shift())
      if (ended) return Promise.resolve(null)
      return new Promise((resolve) => waiters.push(resolve))
    },
  }
}

export function localAddress(prefix) {
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\xation-${prefix}-${process.pid}-${Math.random().toString(16).slice(2)}`
  }

  const dir = process.env.XDG_RUNTIME_DIR ?? path.join(os.homedir(), '.xation', 'run')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })

  const suffix = Math.random().toString(16).slice(2)
  return path.join(dir, `xation-${prefix}-${process.pid}-${suffix}.sock`)
}

export function connectControl() {
  const raw = process.env.XATION_CONTROL ?? ''
  let socket

  if (raw.startsWith('tcp:')) {
    const address = raw.slice('tcp:'.length)
    const index = address.lastIndexOf(':')
    socket = net.connect(Number(address.slice(index + 1)), address.slice(0, index))
  } else if (raw.startsWith('unix:')) {
    socket = net.connect(raw.slice('unix:'.length))
  } else {
    socket = net.connect(raw)
  }

  const reader = createReader(socket)
  return {
    socket,
    send: (message) => writeFrame(socket, message),
    next: reader.next,
    close: () => socket.destroy(),
  }
}

export function dial(address) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(address, () => {
      const reader = createReader(socket)
      resolve({
        next: reader.next,
        send: (message) => writeFrame(socket, message),
        close: () => socket.destroy(),
      })
    })
    socket.on('error', reject)
  })
}
