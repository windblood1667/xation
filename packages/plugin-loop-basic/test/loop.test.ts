import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createKernel } from '@plugagent/kernel'
import type { KernelContext, Plugin } from '@plugagent/kernel'
import type { ChatModel, ModelChunk, ModelRequest } from '@plugagent/plugin-model-openai'
import type { Channel } from '@plugagent/plugin-channel-terminal'

import { createBasicLoop } from '../src/index.ts'

function fakeModel(chunks: readonly ModelChunk[], seen: ModelRequest[] = []): Plugin {
  return {
    manifest: { name: 'fake-model', version: '0.0.1', provides: { 'chat-model': '1.0.0' } },
    activate(ctx) {
      ctx.provide('chat-model', {
        async *stream(request: ModelRequest): AsyncIterable<ModelChunk> {
          seen.push(request)
          for (const chunk of chunks) yield chunk
        },
      } satisfies ChatModel)
    },
  }
}

interface FakeChannel extends Plugin, Channel {
  readonly state: { written: string[]; turns: number }
}

function fakeChannel(interactive = true): FakeChannel {
  const written: string[] = []
  const state = { written, turns: 0 }

  const channel: Channel = {
    interactive,
    readLine: async () => null,
    write: (text) => {
      written.push(text)
    },
    endTurn: () => {
      state.turns += 1
    },
  }

  return {
    manifest: { name: 'fake-channel', version: '0.0.1', provides: { channel: '1.0.0' } },
    activate(ctx) {
      ctx.provide('channel', channel)
    },
    ...channel,
    state,
  }
}

test('把模型输出逐块写给通道，并在结束时收行', async () => {
  const channel = fakeChannel()
  const kernel = createKernel()
  const loop = createBasicLoop()

  await kernel.boot([
    fakeModel([
      { type: 'text', text: '你' },
      { type: 'text', text: '好' },
      { type: 'done', reason: 'stop' },
    ]),
    channel,
    loop,
  ])
  await loop.turn('你好')
  await kernel.shutdown()

  assert.deepEqual(channel.state.written, ['你', '好'])
  assert.equal(channel.state.turns, 1)
})

test('空白输入不发请求，也不写任何东西', async () => {
  const channel = fakeChannel()
  const seen: ModelRequest[] = []
  const kernel = createKernel()
  const loop = createBasicLoop()

  await kernel.boot([fakeModel([], seen), channel, loop])
  await loop.turn('   \n ')
  await kernel.shutdown()

  assert.equal(seen.length, 0)
  assert.deepEqual(channel.state.written, [])
})

test('中途取消写中断提示，且这一轮不进历史', async () => {
  const channel = fakeChannel()
  const kernel = createKernel()
  const loop = createBasicLoop()

  await kernel.boot([
    fakeModel([{ type: 'text', text: '你' }, { type: 'done', reason: 'aborted' }]),
    channel,
    loop,
  ])
  await loop.turn('你好')
  await kernel.shutdown()

  assert.match(channel.state.written.join(''), /已中断/)
  assert.deepEqual(loop.history(), [])
})

test('多轮对话把之前的问答带进下一次请求', async () => {
  const channel = fakeChannel()
  const seen: ModelRequest[] = []
  const kernel = createKernel()
  const loop = createBasicLoop()

  await kernel.boot([
    fakeModel([{ type: 'text', text: '收到' }, { type: 'done', reason: 'stop' }], seen),
    channel,
    loop,
  ])
  await loop.turn('第一句')
  await loop.turn('第二句')
  await kernel.shutdown()

  const second = seen.at(1)
  assert.ok(second !== undefined)
  assert.deepEqual(
    second.messages.map((entry) => entry.content),
    ['第一句', '收到', '第二句'],
  )
})

test('模型失败时把用户消息撤回并向上抛出', async () => {
  const channel = fakeChannel()
  const kernel = createKernel()
  const loop = createBasicLoop()

  const broken: Plugin = {
    manifest: { name: 'broken-model', version: '0.0.1', provides: { 'chat-model': '1.0.0' } },
    activate(ctx: KernelContext) {
      ctx.provide('chat-model', {
        async *stream(): AsyncIterable<ModelChunk> {
          throw new Error('网络断了')
        },
      } satisfies ChatModel)
    },
  }

  await kernel.boot([broken, channel, loop])

  await assert.rejects(() => loop.turn('你好'), /网络断了/)
  assert.deepEqual(loop.history(), [])
  await kernel.shutdown()
})
