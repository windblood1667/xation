import net from 'node:net'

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

export function stdio() {
  const reader = createReader(process.stdin)
  return {
    next: reader.next,
    send: (message) => writeFrame(process.stdout, message),
  }
}

export function parseAddress(address) {
  const index = address.lastIndexOf(':')
  return {
    host: address.slice(0, index),
    port: Number(address.slice(index + 1)),
  }
}

export function dial(address) {
  const { host, port } = parseAddress(address)

  return new Promise((resolve, reject) => {
    const socket = net.connect(port, host, () => {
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
