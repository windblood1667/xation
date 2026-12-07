import fs from 'node:fs'
import net from 'node:net'

import { createReader, socketPath, stdio, writeFrame } from '../_shared/frame.mjs'

const address = socketPath('model')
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

function cleanup() {
  if (process.platform !== 'win32') {
    try {
      fs.unlinkSync(address)
    } catch {
      // 已经不存在就算了
    }
  }
}

process.on('exit', cleanup)

server.listen(address, async () => {
  send({
    type: 'hello',
    protocol: 1,
    name: 'model-fake',
    version: '0.0.1',
    provides: { 'chat-model': '1.0.0' },
    listen: address,
  })

  const welcome = await next()
  token = welcome.token

  for (;;) {
    const message = await next()
    if (message === null || message.type === 'shutdown') process.exit(0)
  }
})
