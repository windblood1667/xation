import { attachToHub, serve } from '../../sdk/src/index.ts'
import type { ModelRequest } from './contracts/chat-model/types.ts'

const CJK = /[\u3000-\u9fff\uff00-\uffef]/
const CONTEXT_WINDOW = 8192

function estimate(text: string): number {
  let tokens = 0
  for (const character of text) tokens += CJK.test(character) ? 1 : 0.25
  return Math.ceil(tokens)
}

function usage(input: string, answer: string): {
  type: 'usage'
  inputTokens: number
  outputTokens: number
  contextWindow: number
} {
  return {
    type: 'usage',
    inputTokens: estimate(input),
    outputTokens: estimate(answer),
    contextWindow: CONTEXT_WINDOW,
  }
}

await serve({
  name: 'model-echo',
  version: '0.0.1',
  provides: { 'model-echo': '1.0.0' },
  optionalRequires: { 'chat-model': '^1.0.0' },
  methods: {
    describe: () => ({ model: 'echo', contextWindow: CONTEXT_WINDOW, efforts: [] }),
    discover: () => ['echo'],
    async *stream(payload) {
      const request = payload as ModelRequest
      const requestText = request.messages.map((message) => message.content).join('\n')
      const last = request.messages.at(-1)

      if (last?.role === 'tool') {
        const answer = `工具返回：${last.content.slice(0, 300)}`
        yield { type: 'text', text: answer }
        yield usage(requestText, answer)
        yield { type: 'done', reason: 'stop' }
        return
      }

      const content = last?.content ?? ''

      if (content.trim() === '记得多少') {
        const conversations = request.messages.filter((message) => message.role !== 'system')
        const answer = `我记得 ${conversations.length} 条。`
        yield { type: 'text', text: answer }
        yield usage(requestText, answer)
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
        yield usage(requestText, '')
        yield { type: 'done', reason: 'tool_calls' }
        return
      }

      const match = /^(?:读|read)\s+(.+)$/.exec(content.trim())

      if (match?.[1] !== undefined) {
        yield {
          type: 'tool_call',
          call: { id: `call-${Date.now()}`, name: 'read', args: { path: match[1] } },
        }
        yield usage(requestText, '')
        yield { type: 'done', reason: 'tool_calls' }
        return
      }

      const imageCount = last?.images?.length ?? 0
      const pieces = [
        '你说的是：',
        content,
        ...(imageCount === 0 ? [] : [`（收到 ${imageCount} 张图片）`]),
        '。',
      ]

      for (const piece of pieces) {
        yield { type: 'text', text: piece }
      }

      yield usage(requestText, pieces.join(''))
      yield { type: 'done', reason: 'stop' }
    },
  },
  async onReady(runtime) {
    if (!runtime.has('chat-model')) return
    await attachToHub(
      runtime.client('chat-model'),
      {
        name: 'echo',
        owner: 'model-echo',
        protocols: ['echo'],
        binding: runtime.binding(),
      },
      'model-echo',
    )
  },
})
