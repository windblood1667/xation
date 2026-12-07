import fs from 'node:fs'
import net from 'node:net'

import { connectControl, createReader, localAddress, writeFrame } from '../_shared/frame.mjs'

const address = localAddress('model')
const control = connectControl()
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

server.listen(address, () => {
  control.send({
    type: 'hello',
    protocol: 1,
    name: 'model-fake',
    version: '0.0.1',
    provides: { 'chat-model': '1.0.0' },
    listen: address,
  })
})

const welcome = await control.next()
token = welcome.token

for (;;) {
  const message = await control.next()
  if (message === null || message.type === 'shutdown') process.exit(0)
}
