import { next, send } from '../_shared/frame.mjs'

send({
  type: 'hello',
  protocol: 1,
  name: 'loop-basic',
  version: '0.0.1',
  provides: { 'chat-loop': '1.0.0' },
  requires: { 'chat-model': '^1.0.0' },
})

await next()

for (;;) {
  const message = await next()
  if (message.type === 'shutdown') process.exit(0)
}
