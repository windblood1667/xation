import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable, Writable } from 'node:stream'

import { createKernel } from '@plugagent/kernel'
import type { Plugin } from '@plugagent/kernel'
import { createTerminalChannel } from '@plugagent/plugin-channel-terminal'
import { createBasicLoop } from '@plugagent/plugin-loop-basic'
import type { ChatModel, ModelChunk } from '@plugagent/plugin-model-openai'

function echoModel(reply: string): Plugin {
  return {
    manifest: { name: 'echo-model', version: '0.0.1', provides: { 'chat-model': '1.0.0' } },
    activate(ctx) {
      ctx.provide('chat-model', {
        async *stream(): AsyncIterable<ModelChunk> {
          yield { type: 'text', text: reply }
          yield { type: 'done', reason: 'stop' }
        },
      } satisfies ChatModel)
    },
  }
}

test('整条链路：一句话进去，一句话出来', async () => {
  const chunks: string[] = []
  const output = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk))
      callback()
    },
  })

  const channel = createTerminalChannel({ input: Readable.from([]), output })
  const loop = createBasicLoop()
  const kernel = createKernel()

  await kernel.boot([echoModel('你好，我是 plugagent。'), channel, loop])
  await loop.turn('你好')
  await kernel.shutdown()

  assert.equal(chunks.join(''), '你好，我是 plugagent。\n')
})
