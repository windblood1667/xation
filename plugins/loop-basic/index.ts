import { serve } from '../../sdk/src/index.ts'
import { createTurn } from './loop.ts'
import type { TurnPayload } from './loop.ts'

let loop: ReturnType<typeof createTurn> | undefined

const runtime = await serve({
  name: 'loop-basic',
  version: '0.0.1',
  provides: { 'chat-loop': '1.0.0' },
  requires: {
    'chat-model': '^1.2.0',
    tool: '^1.1.0',
    policy: '^1.0.0',
    session: '^1.0.0',
    events: '^1.0.0',
  },
  methods: {
    turn: (payload, context) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成。下一步：确认宿主已启动')
      return loop.turn(payload as TurnPayload, context)
    },
    sessionInfo: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成。下一步：确认宿主已启动')
      return loop.info()
    },
    sessions: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成。下一步：确认宿主已启动')
      return loop.sessions()
    },
    resume: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成。下一步：确认宿主已启动')
      return loop.resume(payload as { sessionId?: string; latest?: boolean })
    },
    answer: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成。下一步：确认宿主已启动')
      return loop.answer(payload as { id: string; value: string })
    },
    clear: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成。下一步：确认宿主已启动')
      return loop.clear()
    },
    compact: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成。下一步：确认宿主已启动')
      return loop.compact()
    },
    history: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成。下一步：确认宿主已启动')
      return loop.history()
    },
    recap: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成。下一步：确认宿主已启动')
      return loop.recap()
    },
    rewind: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成。下一步：确认宿主已启动')
      const input = payload as { index?: unknown; summarize?: unknown }
      return loop.rewind(Number(input.index ?? -1), input.summarize === true)
    },
  },
})

loop = createTurn(
  runtime.client('chat-model'),
  runtime.client('tool'),
  runtime.client('policy'),
  runtime.client('session'),
  runtime.client('events'),
)
