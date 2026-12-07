import type { Client } from '../../sdk/src/index.ts'
import type { ChatMessage, ModelChunk, ToolCall } from '../../plugins-official/model-openai/types.ts'

export interface TurnPayload {
  readonly text: string
}

interface Verdict {
  readonly decision: 'allow' | 'deny' | 'ask'
  readonly reason: string
}

export interface TurnContext {
  readonly signal: AbortSignal
}

interface ToolInfo {
  readonly name: string
  readonly kind: 'read' | 'edit' | 'execute' | 'network'
  readonly description: string
  readonly parameters: Record<string, unknown>
}

const MAX_STEPS = 8

export function createTurn(model: Client, tools: Client, policy: Client) {
  const transcript: ChatMessage[] = []

  return async function* turn(
    payload: TurnPayload,
    context: TurnContext,
  ): AsyncGenerator<unknown> {
    transcript.push({ role: 'user', content: payload.text })

    const list = (await tools.call('list', {})) as ToolInfo[]
    const descriptors = list.map(({ name, description, parameters }) => ({
      name,
      description,
      parameters,
    }))

    for (let step = 0; step < MAX_STEPS; step += 1) {
      const calls: ToolCall[] = []
      let answer = ''

      const stream = model.stream(
        'stream',
        { messages: [...transcript], tools: descriptors },
        { signal: context.signal },
      ) as AsyncIterable<ModelChunk>

      for await (const chunk of stream) {
        if (context.signal.aborted) return

        if (chunk.type === 'text') {
          answer += chunk.text
          yield { type: 'text', text: chunk.text }
          continue
        }

        if (chunk.type === 'tool_call') {
          calls.push(chunk.call)
          continue
        }

        break
      }

      if (calls.length === 0) {
        transcript.push({ role: 'assistant', content: answer })
        return
      }

      transcript.push({ role: 'assistant', content: answer, toolCalls: calls })

      for (const call of calls) {
        const info = list.find((tool) => tool.name === call.name)

        let output: string
        if (info === undefined) {
          output = `没有这个工具：${call.name}。下一步：只调用列表里的工具`
        } else {
          const verdict = (await policy.call('decide', {
            tool: { name: call.name, kind: info.kind },
          })) as Verdict

          if (verdict.decision === 'deny') {
            output = `已拒绝：${verdict.reason}`
          } else if (verdict.decision === 'ask') {
            output = `需要确认：${verdict.reason}。下一步：在终端里切换权限模式，或对该工具授权`
          } else {
            try {
              output = String(await tools.call('call', { name: call.name, args: call.args }))
            } catch (error) {
              output = `工具执行失败：${error instanceof Error ? error.message : String(error)}`
            }
          }
        }

        yield { type: 'tool', name: call.name, output }
        transcript.push({
          role: 'tool',
          content: output,
          toolCallId: call.id,
          toolName: call.name,
        })
      }
    }

    yield { type: 'text', text: '\n（工具调用次数达到上限，先停在这里）' }
  }
}
