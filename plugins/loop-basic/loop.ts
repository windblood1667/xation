import type { Client } from '../../sdk/src/index.ts'
import type {
  ChatMessage,
  EffortLevel,
  ModelChunk,
  ToolCall,
} from '../../contracts/chat-model/types.ts'

export interface TurnPayload {
  readonly text: string
  readonly effort?: EffortLevel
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

export function createTurn(
  model: Client,
  tools: Client,
  policy: Client,
  session: Client,
  events: Client,
) {
  const transcript: ChatMessage[] = []
  let sessionId: string | null = null
  let resumed = false
  let sessionTokens = 0

  async function ensureSession(): Promise<string> {
    if (sessionId !== null) return sessionId

    const wanted = process.env['XATION_RESUME'] ?? ''

    if (wanted === 'latest') {
      const ref = (await session.call('latest', {})) as { id: string } | null
      if (ref !== null) {
        const data = (await session.call('load', { sessionId: ref.id })) as {
          id: string
          records: ChatMessage[]
        } | null
        if (data !== null) {
          transcript.push(...data.records)
          sessionId = data.id
          resumed = true
        }
      }
    } else if (wanted.length > 0) {
      const data = (await session.call('load', { sessionId: wanted })) as {
        id: string
        records: ChatMessage[]
      } | null
      if (data !== null) {
        transcript.push(...data.records)
        sessionId = data.id
        resumed = true
      }
    }

    if (sessionId === null) {
      sessionId = `s-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
    }

    return sessionId
  }

  async function record(message: ChatMessage): Promise<void> {
    const id = await ensureSession()
    await session.call('append', { sessionId: id, record: { ...message, at: Date.now() } })
  }

  async function info(): Promise<{ id: string; resumed: boolean; messages: number; tokens: number }> {
    return { id: await ensureSession(), resumed, messages: transcript.length, tokens: sessionTokens }
  }

  const turn = async function* turnInternal(
    payload: TurnPayload,
    context: TurnContext,
  ): AsyncGenerator<unknown> {
    await ensureSession()
    const userMessage: ChatMessage = { role: 'user', content: payload.text }
    transcript.push(userMessage)
    await record(userMessage)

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
        {
          messages: [...transcript],
          tools: descriptors,
          ...(payload.effort === undefined ? {} : { effort: payload.effort }),
        },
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

        if (chunk.type === 'usage') {
          sessionTokens += chunk.inputTokens + chunk.outputTokens
          yield {
            type: 'usage',
            inputTokens: chunk.inputTokens,
            outputTokens: chunk.outputTokens,
            contextWindow: chunk.contextWindow,
            sessionTokens,
          }
          continue
        }

        break
      }

      if (calls.length === 0) {
        const message: ChatMessage = { role: 'assistant', content: answer }
        transcript.push(message)
        await record(message)
        return
      }

      const assistantMessage: ChatMessage = { role: 'assistant', content: answer, toolCalls: calls }
      transcript.push(assistantMessage)
      await record(assistantMessage)

      for (const call of calls) {
        const info = list.find((tool) => tool.name === call.name)
        const startedAt = Date.now()

        try {
          await events.call('publish', {
            topic: 'tool.before',
            payload: { name: call.name, kind: info?.kind ?? 'unknown' },
          })
        } catch {
          // 事件发不出去不该阻断工具执行
        }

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

        try {
          await events.call('publish', {
            topic: 'tool.after',
            payload: {
              name: call.name,
              output: output.slice(0, 200),
              ms: Date.now() - startedAt,
            },
          })
        } catch {
          // 同上：诊断断线不影响主流程
        }

        yield { type: 'tool', name: call.name, output }
        const toolMessage: ChatMessage = {
          role: 'tool',
          content: output,
          toolCallId: call.id,
          toolName: call.name,
        }
        transcript.push(toolMessage)
        await record(toolMessage)
      }
    }

    yield { type: 'text', text: '\n（工具调用次数达到上限，先停在这里）' }
  }

  return { turn, info }
}
