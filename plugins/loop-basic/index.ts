import { serve } from '../../sdk/src/index.ts'
import { createTurn } from './loop.ts'

let turn: ReturnType<typeof createTurn> | undefined

const runtime = await serve({
  name: 'loop-basic',
  version: '0.0.1',
  provides: { 'chat-loop': '1.0.0' },
  requires: { 'chat-model': '^1.0.0', tool: '^1.0.0', policy: '^1.0.0' },
  methods: {
    turn: (payload, context) => {
      if (turn === undefined) throw new Error('对话循环还没装配完成。下一步：确认宿主已启动')
      return turn(payload as { text: string; allowEdits?: boolean }, context)
    },
  },
})

turn = createTurn(runtime.client('chat-model'), runtime.client('tool'), runtime.client('policy'))
