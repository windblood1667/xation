import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createKernel } from '@plugagent/kernel'
import type { KernelContext, Plugin } from '@plugagent/kernel'
import type { ChatModel } from '@plugagent/plugin-model-openai'
import type { Channel } from '@plugagent/plugin-channel-terminal'

import { createBasicLoop } from '../src/index.ts'

test('模型以抛异常的方式取消时也按中断处理，不向上报错', async () => {
  const written: string[] = []
  let turns = 0
  const controller = new AbortController()

  const surface: Channel = {
    interactive: false,
    readLine: async () => null,
    write: (text) => {
      written.push(text)
    },
    endTurn: () => {
      turns += 1
    },
  }

  const channel: Plugin = {
    manifest: { name: 'fake-channel', version: '0.0.1', provides: { channel: '1.0.0' } },
    activate(ctx: KernelContext) {
      ctx.provide('channel', surface)
    },
  }

  const model: Plugin = {
    manifest: { name: 'fake-model', version: '0.0.1', provides: { 'chat-model': '1.0.0' } },
    activate(ctx: KernelContext) {
      ctx.provide('chat-model', {
        async *stream(): AsyncIterable<never> {
          controller.abort()
          const error = new Error('aborted')
          error.name = 'AbortError'
          throw error
        },
      } satisfies ChatModel)
    },
  }

  const kernel = createKernel()
  const loop = createBasicLoop()

  await kernel.boot([model, channel, loop])
  await loop.turn('你好', { signal: controller.signal })
  await kernel.shutdown()

  assert.match(written.join(''), /已中断/)
  assert.deepEqual(loop.history(), [])
  assert.equal(turns, 1)
})
