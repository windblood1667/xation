import readline from 'node:readline'

import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'

let loop: Client

const runtime = await serve({
  name: 'channel-terminal',
  version: '0.0.1',
  provides: { channel: '1.0.0' },
  requires: { 'chat-loop': '^1.0.0' },
  methods: {},
})

loop = runtime.client('chat-loop')

const terminal = readline.createInterface({ input: process.stdin, terminal: false })
const lines = terminal[Symbol.asyncIterator]()

process.stdout.write('> ')

for (;;) {
  const next = await lines.next()
  if (next.done === true) break

  const text = String(next.value)
  if (text.trim().length === 0) continue

  try {
    for await (const event of loop.stream('turn', { text })) {
      const chunk = event as { readonly type?: string; readonly text?: string }
      if (chunk.type === 'text') process.stdout.write(chunk.text ?? '')
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    process.stdout.write(`\n出错了：${reason}`)
  }

  process.stdout.write('\n> ')
}

runtime.close()
process.exit(0)
