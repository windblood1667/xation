import { serve } from '../../sdk/src/index.ts'
import type { ModelRequest } from '../../plugins-official/model-openai/types.ts'

await serve({
  name: 'model-echo',
  version: '0.0.1',
  provides: { 'chat-model': '1.0.0' },
  methods: {
    async *stream(payload) {
      const request = payload as ModelRequest
      const last = request.messages.at(-1)

      if (last?.role === 'tool') {
        yield { type: 'text', text: `工具返回：${last.content.slice(0, 300)}` }
        yield { type: 'done', reason: 'stop' }
        return
      }

      const content = last?.content ?? ''

      if (content.trim() === '记得多少') {
        yield { type: 'text', text: `我记得 ${request.messages.length} 条。` }
        yield { type: 'done', reason: 'stop' }
        return
      }

      if (content.trim() === '执行命令') {
        const args =
          process.platform === 'win32'
            ? { command: 'git', args: ['--version'] }
            : { command: 'pwd' }

        yield {
          type: 'tool_call',
          call: { id: `call-${Date.now()}`, name: 'run', args },
        }
        yield { type: 'done', reason: 'tool_calls' }
        return
      }

      const match = /^(?:读|read)\s+(.+)$/.exec(content.trim())

      if (match?.[1] !== undefined) {
        yield {
          type: 'tool_call',
          call: { id: `call-${Date.now()}`, name: 'read', args: { path: match[1] } },
        }
        yield { type: 'done', reason: 'tool_calls' }
        return
      }

      for (const piece of ['你说的是：', content, '。']) {
        yield { type: 'text', text: piece }
      }
      yield { type: 'done', reason: 'stop' }
    },
  },
})
