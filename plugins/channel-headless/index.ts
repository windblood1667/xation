import readline from 'node:readline'

import { serve } from '../../sdk/src/index.ts'
import { runHeadlessCommand } from './dispatch.ts'
import type { HeadlessRequest } from './dispatch.ts'
import { createTurnView } from './view.ts'

const runtime = await serve({
  name: 'channel-headless',
  version: '0.0.1',
  provides: { channel: '1.0.0' },
  requires: { 'chat-loop': '^1.0.0' },
  optionalRequires: { commands: '^1.0.0' },
  methods: {},
})

const loop = runtime.client('chat-loop')
const commands = runtime.has('commands') ? runtime.client('commands') : undefined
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

  let request: HeadlessRequest
  try {
    request = JSON.parse(text) as HeadlessRequest
  } catch {
    process.stdout.write(`${JSON.stringify({ type: 'error', reason: '输入不是合法 JSON' })}\n`)
    continue
  }

  if (request.type === 'command') {
    const result = await runHeadlessCommand(commands, request)
    process.stdout.write(`${JSON.stringify(result)}\n`)
    continue
  }

  const hasImages = Array.isArray(request.images) && request.images.length > 0
  if (
    request.type !== 'text' ||
    ((request.text ?? '').length === 0 && !hasImages)
  ) {
    process.stdout.write(
      `${JSON.stringify({ type: 'error', reason: '只接受 {"type":"text","text":"..."} 或 {"type":"command","text":"/..."}' })}\n`,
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
