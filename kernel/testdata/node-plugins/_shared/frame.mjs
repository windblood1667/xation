let buffer = Buffer.alloc(0)
const queue = []
let waiter = null

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])

  for (;;) {
    if (buffer.length < 4) break

    const size = buffer.readUInt32BE(0)
    if (buffer.length < 4 + size) break

    const message = JSON.parse(buffer.subarray(4, 4 + size).toString('utf8'))
    buffer = buffer.subarray(4 + size)

    if (waiter) {
      const resolve = waiter
      waiter = null
      resolve(message)
    } else {
      queue.push(message)
    }
  }
})

export function next() {
  if (queue.length > 0) return Promise.resolve(queue.shift())
  return new Promise((resolve) => {
    waiter = resolve
  })
}

export function send(message) {
  const payload = Buffer.from(JSON.stringify(message), 'utf8')
  const header = Buffer.alloc(4)
  header.writeUInt32BE(payload.length, 0)
  process.stdout.write(Buffer.concat([header, payload]))
}
