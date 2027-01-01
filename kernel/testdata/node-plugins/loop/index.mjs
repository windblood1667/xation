import { connectControl, dial } from '../_shared/frame.mjs'

const control = connectControl()

control.send({
  type: 'hello',
  protocol: 1,
  name: 'loop-basic',
  version: '0.0.1',
  requires: { 'model-fake': '^0.0.1' },
  listen: '',
})

const welcome = await control.next()
const binding = welcome.bindings['model-fake']

const peer = await dial(binding.address)
peer.send({ type: 'connect', token: binding.token, from: 'loop-basic' })
peer.send({ type: 'request', id: '1', method: 'ping', payload: { text: 'hello model' } })

const response = await peer.next()
console.error(`ROUTED ${response.payload.text}`)

for (;;) {
  const message = await control.next()
  if (message === null || message.type === 'shutdown') process.exit(0)
}
