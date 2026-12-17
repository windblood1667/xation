import readline from 'node:readline'

import { serve } from '../../sdk/src/index.ts'
import { createTurnView } from './view.ts'

const runtime = await serve({
  name: 'channel-headless',
  version: '0.0.1',
  provides: { channel: '1.0.0' },
  requires: { 'chat-loop': '^1.0.0' },
  methods: {},
})

const loop = runtime.client('chat-loop')
const sink = {
  write(line: string) {
    process.stdout.write(line)
  },
}

process.stdout.write(`${JSON.stringify({ type: 'ready' })}\n`)

const lines = readline.createInterface({ input: process.stdin, terminal: false })

for await (const line of lines) {
  const text = line.trim()
  if (text.length === 0) continue

  let request: { type?: string; text?: string; images?: unknown }
  try {
    request = JSON.parse(text) as { type?: string; text?: string; images?: unknown }
  } catch {
    process.stdout.write(`${JSON.stringify({ type: 'error', reason: '输入不是合法 JSON' })}\n`)
    continue
  }

  const hasImages = Array.isArray(request.images) && request.images.length > 0
  if (
    request.type !== 'text' ||
    ((request.text ?? '').length === 0 && !hasImages)
  ) {
    process.stdout.write(
      `${JSON.stringify({ type: 'error', reason: '只接受 {"type":"text","text":"..."}，可附带 images 数组' })}\n`,
    )
    continue
  }

  const view = createTurnView(sink)
  view.begin()

  for await (const event of loop.stream('turn', {
    text: request.text ?? '',
    ...(hasImages ? { images: request.images } : {}),
  })) {
    const chunk = event as {
      type?: string
      text?: string
      name?: string
      output?: string
      id?: string
    }
    if (chunk.type === 'approval' && chunk.id !== undefined) {
      await loop.call('answer', { id: chunk.id, value: 'deny' })
      continue
    }
    if (chunk.type === 'text') view.event({ type: 'text', text: chunk.text ?? '' })
    if (chunk.type === 'tool') {
      view.event({ type: 'tool', name: chunk.name ?? '', output: chunk.output ?? '' })
    }
  }

  view.end()
}

runtime.close()
process.exit(0)
