import net from 'node:net'

import { createReader, stdio, writeFrame } from '../_shared/frame.mjs'

const { send, next } = stdio()
let token = ''

const server = net.createServer((socket) => {
  const reader = createReader(socket)

  reader.next().then((hello) => {
    if (hello === null || hello.type !== 'connect' || hello.token !== token) {
      socket.destroy()
      return
    }

    ;(async () => {
      for (;;) {
        const message = await reader.next()
        if (message === null) return

        if (message.type === 'request' && message.method === 'ping') {
          writeFrame(socket, {
            type: 'response',
            id: message.id,
            payload: { text: 'pong' },
          })
        }
      }
    })()
  })
})

server.listen(0, '127.0.0.1', async () => {
  const address = server.address()
  const listen = `127.0.0.1:${address.port}`

  send({
    type: 'hello',
    protocol: 1,
    name: 'model-fake',
    version: '0.0.1',
    provides: { 'chat-model': '1.0.0' },
    listen,
  })

  const welcome = await next()
  token = welcome.token

  for (;;) {
    const message = await next()
    if (message === null || message.type === 'shutdown') process.exit(0)
  }
})
