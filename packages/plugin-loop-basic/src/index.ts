import type { Plugin } from '@plugagent/kernel'
import type { ChatMessage, ChatModel } from '@plugagent/plugin-model-openai'
import type { Channel } from '@plugagent/plugin-channel-terminal'

export interface ChatLoop {
  turn(input: string, options?: { signal?: AbortSignal }): Promise<void>
  history(): readonly ChatMessage[]
}

export interface BasicLoopPlugin extends Plugin, ChatLoop {}

export function createBasicLoop(): BasicLoopPlugin {
  const transcript: ChatMessage[] = []
  let model: ChatModel | undefined
  let channel: Channel | undefined

  async function turn(input: string, options: { signal?: AbortSignal } = {}): Promise<void> {
    const text = input.trim()
    if (text.length === 0) return

    const activeModel = model
    const activeChannel = channel
    if (activeModel === undefined || activeChannel === undefined) {
      throw new Error('对话循环还没有装配完成。下一步：确认内核已经成功启动。')
    }

    transcript.push({ role: 'user', content: text })

    let answer = ''
    let aborted = false

    try {
      const signal = options.signal ?? new AbortController().signal

      for await (const chunk of activeModel.stream({ messages: [...transcript] }, { signal })) {
        if (chunk.type === 'text') {
          answer += chunk.text
          activeChannel.write(chunk.text)
          continue
        }

        aborted = chunk.reason === 'aborted'
        break
      }
    } catch (error) {
      transcript.pop()

      if (options.signal?.aborted === true) {
        activeChannel.write('\n[已中断]')
        activeChannel.endTurn()
        return
      }

      activeChannel.endTurn()
      throw error
    }

    if (aborted) {
      transcript.pop()
      activeChannel.write('\n[已中断]')
      activeChannel.endTurn()
      return
    }

    activeChannel.endTurn()
    transcript.push({ role: 'assistant', content: answer })
  }

  return {
    manifest: {
      name: 'loop-basic',
      version: '0.0.1',
      provides: { 'chat-loop': '1.0.0' },
      requires: { 'chat-model': '^1.0.0', channel: '^1.0.0' },
    },
    activate(ctx) {
      model = ctx.consume<ChatModel>('chat-model')
      channel = ctx.consume<Channel>('channel')
      ctx.provide('chat-loop', { turn, history: () => [...transcript] } satisfies ChatLoop)
    },
    turn,
    history: () => [...transcript],
  }
}
