import fs from 'node:fs'
import path from 'node:path'

import type { Client } from '../../sdk/src/index.ts'
import type {
  ChatMessage,
  EffortLevel,
  ModelChunk,
  ToolCall,
} from '../../contracts/chat-model/types.ts'
import {
  appendAutoMemory,
  expandCommand,
  loadAutoMemory,
  loadCommands,
  loadMemory,
  loadSkills,
  skillToolDescription,
} from './extensions.ts'
import {
  autocompactFrom,
  compactToKeep,
  compactionOptions,
  estimateMessageTokens,
  shouldAutocompact,
  splitForCompaction,
} from './compaction.ts'
import type { AutocompactInput } from './compaction.ts'
import { loadHooks, runHooks } from './hooks.ts'
import { buildSystemPrompt, workspaceDir } from './system.ts'

type TimedMessage = ChatMessage & { readonly at?: number }

export interface TurnPayload {
  readonly text: string
  readonly effort?: EffortLevel
  readonly autocompact?: AutocompactInput
}

interface Verdict {
  readonly decision: 'allow' | 'deny' | 'ask'
  readonly reason: string
}

export interface TurnContext {
  readonly signal: AbortSignal
}

export interface SessionSummary {
  readonly id: string
  readonly messages: number
  readonly at: number
  readonly preview: string
  readonly storage?: string
}

interface SessionRecords {
  readonly id: string
  readonly records: Array<ChatMessage & { readonly at?: number }>
}

interface ToolInfo {
  readonly name: string
  readonly kind: 'read' | 'edit' | 'execute' | 'network'
  readonly description: string
  readonly parameters: Record<string, unknown>
}

const MAX_STEPS = 8

const AGENT_TOOL = {
  name: 'agent',
  description: '启动一个隔离子代理完成独立任务，只返回它的最终答复',
  parameters: {
    type: 'object',
    properties: {
      task: { type: 'string', description: '交给子代理的任务' },
    },
    required: ['task'],
  },
} as const

const ASK_TOOL = {
  name: 'ask',
  description: '向用户提问，可以给选项，也可以让用户自由输入',
  parameters: {
    type: 'object',
    properties: {
      question: { type: 'string', description: '要问用户的问题' },
      options: {
        type: 'array',
        items: { type: 'string' },
        description: '可选项；用户也可以自由输入',
      },
      allowInput: { type: 'boolean', description: '是否允许自由输入，默认 true' },
    },
    required: ['question'],
  },
} as const

export function createTurn(
  model: Client,
  tools: Client,
  policy: Client,
  session: Client,
  events: Client,
) {
  const transcript: TimedMessage[] = []
  const pendingAsks = new Map<string, (value: string) => void>()
  let sessionId: string | null = null
  let resumed = false
  let sessionTokens = 0
  let lastInputTokens = 0
  let lastContextWindow = 0
  let describedContextWindow = 0
  let warnedNoContextWindow = false
  let sessionMethods: readonly string[] | null = null

  async function supports(method: string): Promise<boolean> {
    if (sessionMethods === null) {
      try {
        const info = (await session.call('describe', {})) as { methods?: unknown } | null
        sessionMethods = Array.isArray(info?.methods)
          ? info.methods.filter((value): value is string => typeof value === 'string')
          : []
      } catch {
        // 旧会话实现没有 describe；按“不支持扩展方法”处理
        sessionMethods = []
      }
    }
    return sessionMethods.includes(method)
  }

  function preferredStorage(): string | undefined {
    const configured = process.env['XATION_SESSION_STORAGE'] ?? ''
    return configured.length > 0 ? configured : undefined
  }

  async function newSession(storage?: string): Promise<string> {
    if (await supports('create')) {
      const created = (await session.call(
        'create',
        storage === undefined ? {} : { storage },
      )) as { id?: unknown } | null
      if (created !== null && typeof created.id === 'string' && created.id.length > 0) {
        return created.id
      }
    }
    if (storage !== undefined) {
      throw new Error(
        '当前会话存储不支持指定格式。下一步：安装 session-router 和对应存储插件',
      )
    }
    return `s-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
  }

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
      sessionId = await newSession(preferredStorage())
    }

    return sessionId
  }

  async function record(message: TimedMessage): Promise<void> {
    const id = await ensureSession()
    await session.call('append', {
      sessionId: id,
      record: { ...message, at: message.at ?? Date.now() },
    })
  }

  async function runSubagent(task: string, signal: AbortSignal): Promise<string> {
    let answer = ''

    const stream = model.stream(
      'stream',
      {
        messages: [
          {
            role: 'system',
            content: '你是一个隔离子代理。只完成交给你的任务，直接给结果，不要展开过程。',
          },
          { role: 'user', content: task },
        ],
        tools: [],
      },
      { signal },
    ) as AsyncIterable<ModelChunk>

    for await (const chunk of stream) {
      if (signal.aborted) break
      if (chunk.type === 'text') answer += chunk.text
      if (chunk.type === 'done') break
    }

    return answer.trim().length > 0 ? answer : '子代理没有返回内容。'
  }

  async function info(): Promise<{ id: string; resumed: boolean; messages: number; tokens: number }> {
    return { id: await ensureSession(), resumed, messages: transcript.length, tokens: sessionTokens }
  }

  function transcriptText(messages: readonly ChatMessage[]): string {
    return messages
      .map((message) => {
        const name = message.toolName === undefined ? '' : `(${message.toolName})`
        return `${message.role}${name}: ${message.content.slice(0, 2000)}`
      })
      .join('\n')
  }

  async function callModelText(
    systemPrompt: string,
    messages: readonly ChatMessage[],
    parent?: AbortSignal,
  ): Promise<string | null> {
    if (messages.length === 0) return null
    if (parent?.aborted === true) return null

    const controller = new AbortController()
    const onAbort = (): void => controller.abort()
    parent?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => controller.abort(), 20_000)

    try {
      let text = ''
      const stream = model.stream(
        'stream',
        {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: transcriptText(messages) },
          ],
          tools: [],
        },
        { signal: controller.signal },
      ) as AsyncIterable<ModelChunk>

      for await (const chunk of stream) {
        if (chunk.type === 'text') text += chunk.text
        if (chunk.type === 'done') break
      }

      return text.trim().length > 0 ? text.trim() : null
    } catch {
      // 摘要/回顾失败时由调用方降级为丢弃较早消息并显示原因，不阻断主对话
      return null
    } finally {
      clearTimeout(timer)
      parent?.removeEventListener('abort', onAbort)
    }
  }

  function summarize(messages: readonly ChatMessage[], parent?: AbortSignal): Promise<string | null> {
    return callModelText(
      '你是会话压缩器。把下面的较早对话压缩成一段中文摘要，保留：目标、已确认事实、改过的文件或命令、未完成任务、用户偏好。不要编造，不超过 300 字。',
      messages,
      parent,
    )
  }

  async function recap(): Promise<string | null> {
    if (transcript.length === 0) return null
    return callModelText(
      '用一段话回顾当前会话：用户想做什么、已经完成了什么、还有什么没完成。不要编造，不超过 120 字。',
      transcript,
    )
  }

  async function rewind(
    index: number,
    summarizeBranch: boolean,
  ): Promise<{
    readonly records: TimedMessage[]
    readonly editorText: string
    readonly dropped: number
    readonly summarized: boolean
    readonly id: string
  }> {
    const selected = transcript[index]
    if (selected === undefined || selected.role !== 'user') {
      throw new Error('只能回退到用户消息。下一步：在列表里选一条用户消息')
    }

    const removed = transcript.slice(index)
    const kept: TimedMessage[] = transcript.slice(0, index)
    let summarized = false

    if (summarizeBranch && removed.length > 0) {
      const summary = await summarize(removed)
      if (summary !== null) {
        kept.push({
          role: 'system',
          content: `[分支摘要]\n${summary}`,
          at: Date.now(),
        })
        summarized = true
      }
    }

    const newId = `s-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
    for (const message of kept) {
      await session.call('append', {
        sessionId: newId,
        record: { ...message, at: message.at ?? Date.now() },
      })
    }

    transcript.length = 0
    transcript.push(...kept)
    sessionId = newId
    resumed = false
    sessionTokens = 0
    lastInputTokens = 0
    lastContextWindow = 0

    return {
      records: [...transcript],
      editorText: selected.content,
      dropped: removed.length,
      summarized,
      id: newId,
    }
  }

  function sessionExists(): { readonly exists: boolean } {
    return { exists: sessionId !== null }
  }

  async function sessionStatus(): Promise<{
    readonly exists: boolean
    readonly id: string | null
    readonly messages: number
    readonly tokens: number
    readonly storage: string | null
  }> {
    if (sessionId === null) {
      return { exists: false, id: null, messages: 0, tokens: 0, storage: null }
    }

    let storage: string | null = null
    if (await supports('storageOf')) {
      const info = (await session.call('storageOf', { sessionId })) as {
        storage?: unknown
      } | null
      storage = typeof info?.storage === 'string' ? info.storage : null
    }

    return {
      exists: true,
      id: sessionId,
      messages: transcript.length,
      tokens: sessionTokens,
      storage,
    }
  }

  function setWorkspace(input: { readonly path: string }): { readonly workspace: string } {
    const target = path.resolve(input.path)
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
      throw new Error(`工作目录不存在：${target}。下一步：确认路径是一个目录`)
    }
    process.chdir(target)
    process.env['XATION_WORKSPACE'] = target
    return { workspace: target }
  }

  async function clear(input: { readonly storage?: string } = {}): Promise<{ readonly id: string }> {
    transcript.length = 0
    sessionId = await newSession(input.storage ?? preferredStorage())
    resumed = false
    sessionTokens = 0
    lastInputTokens = 0
    lastContextWindow = 0
    return { id: sessionId }
  }

  async function compact(): Promise<{
    readonly dropped: number
    readonly messages: number
    readonly summarized: boolean
  }> {
    const plan = splitForCompaction(transcript, compactionOptions().keepMessages)
    if (plan.dropped.length === 0) {
      return { dropped: 0, messages: transcript.length, summarized: false }
    }

    const summary = await summarize(plan.dropped)
    const messages =
      summary === null
        ? compactToKeep(transcript, compactionOptions().keepMessages).messages
        : [
            {
              role: 'system' as const,
              content: `[会话摘要]\n${summary}`,
              at: Date.now(),
            },
            ...plan.kept,
          ]

    transcript.length = 0
    transcript.push(...messages)
    return {
      dropped: plan.dropped.length,
      messages: transcript.length,
      summarized: summary !== null,
    }
  }

  function history(): ChatMessage[] {
    return [...transcript]
  }

  function answer(input: { readonly id: string; readonly value: string }): { readonly ok: boolean } {
    const resolve = pendingAsks.get(input.id)
    if (resolve === undefined) return { ok: false }
    pendingAsks.delete(input.id)
    resolve(input.value)
    return { ok: true }
  }

  async function loadSession(sessionId: string): Promise<SessionRecords | null> {
    const data = (await session.call('load', { sessionId })) as SessionRecords | null
    return data
  }

  async function sessions(): Promise<SessionSummary[]> {
    const refs = (await session.call('list', {})) as Array<{ id: string; storage?: unknown }>
    const summaries: SessionSummary[] = []

    for (const ref of refs) {
      const data = await loadSession(ref.id)
      if (data === null) continue
      const last = data.records.at(-1)
      const firstUser = data.records.find((record) => record.role === 'user')
      const storage = typeof ref.storage === 'string' ? ref.storage : undefined
      summaries.push({
        id: ref.id,
        messages: data.records.length,
        at: last?.at ?? 0,
        preview: (firstUser?.content ?? '').replace(/\s+/g, ' ').slice(0, 60),
        ...(storage === undefined ? {} : { storage }),
      })
    }

    return summaries.sort((left, right) => right.at - left.at)
  }

  async function resume(input: {
    readonly sessionId?: string
    readonly latest?: boolean
  }): Promise<SessionRecords> {
    let wanted = input.sessionId ?? ''
    if (input.latest === true) {
      const ref = (await session.call('latest', {})) as { id: string } | null
      wanted = ref?.id ?? ''
    }
    if (wanted.length === 0) {
      throw new Error('没有可恢复的会话。下一步：先用 /sessions 查看')
    }

    const data = await loadSession(wanted)
    if (data === null) {
      throw new Error(`没有这个会话：${wanted}。下一步：用 /sessions 查看列表`)
    }

    transcript.length = 0
    transcript.push(...data.records)
    sessionId = data.id
    resumed = data.records.length > 0
    sessionTokens = 0
    lastInputTokens = 0
    lastContextWindow = 0
    return data
  }

  const turn = async function* turnInternal(
    payload: TurnPayload,
    context: TurnContext,
  ): AsyncGenerator<unknown> {
    await ensureSession()
    const memory = [loadMemory(), loadAutoMemory()].filter((part) => part.length > 0).join('\n\n')
    const skills = loadSkills()
    const hooks = loadHooks()
    let compactNotified = false
    let userText = expandCommand(payload.text, loadCommands())
    const promptHook = runHooks(hooks, {
      event: 'UserPromptSubmit',
      prompt: userText,
      cwd: process.cwd(),
    })

    if (promptHook.blocked) {
      yield { type: 'text', text: `hook 阻止了这次提交：${promptHook.output}` }
      return
    }

    if (promptHook.output.length > 0) {
      userText = `${userText}\n\n[hook]\n${promptHook.output}`
    }

    const userMessage: TimedMessage = { role: 'user', content: userText, at: Date.now() }
    transcript.push(userMessage)
    await record(userMessage)

    const list = (await tools.call('list', {})) as ToolInfo[]
    const descriptors = [
      ...list.map(({ name, description, parameters }) => ({
        name,
        description,
        parameters,
      })),
      AGENT_TOOL,
      ASK_TOOL,
      ...(skills.length === 0
        ? []
        : [
            {
              name: 'skill',
              description: skillToolDescription(skills),
              parameters: {
                type: 'object',
                properties: {
                  name: { type: 'string', description: '技能名' },
                },
                required: ['name'],
              },
            },
          ]),
    ]

    let modelName = '未知模型'
    try {
      const info = (await model.call('describe', {})) as {
        model?: unknown
        contextWindow?: unknown
      } | null
      if (info !== null && typeof info.model === 'string' && info.model.length > 0) {
        modelName = info.model
      }
      if (
        info !== null &&
        typeof info.contextWindow === 'number' &&
        info.contextWindow > 0
      ) {
        describedContextWindow = Math.floor(info.contextWindow)
      }
    } catch {
      // 旧模型插件没有 describe；系统提示里用通用名称，不影响对话
    }

    const systemText = [
      buildSystemPrompt({
        cwd: workspaceDir(),
        model: modelName,
        tools: descriptors.map(({ name, description }) => ({ name, description })),
      }),
      memory,
    ]
      .filter((part) => part.length > 0)
      .join('\n\n')

    for (let step = 0; step < MAX_STEPS; step += 1) {
      if (context.signal.aborted) return
      const calls: ToolCall[] = []
      let answer = ''
      const autocompact = autocompactFrom(payload.autocompact)
      const metric = {
        tokens: lastInputTokens > 0 ? lastInputTokens : estimateMessageTokens(transcript),
        source: lastInputTokens > 0 ? ('usage' as const) : ('estimate' as const),
        contextWindow:
          lastContextWindow > 0 ? lastContextWindow : describedContextWindow,
      }

      if (
        autocompact.mode === 'percent' &&
        metric.contextWindow <= 0 &&
        !warnedNoContextWindow
      ) {
        warnedNoContextWindow = true
        yield {
          type: 'text',
          text: '\n[compact] 当前模型没有报告上下文窗口，百分比阈值暂不生效。下一步：/doctor 或改用 /autocompact <token>\n',
        }
      }

      let compacted = { messages: [...transcript], dropped: 0 }
      let summarized = false

      if (shouldAutocompact(metric, autocompact)) {
        const plan = splitForCompaction(transcript, autocompact.keepMessages)
        if (plan.dropped.length > 0) {
          const summary = await summarize(plan.dropped, context.signal)
          if (context.signal.aborted) return

          if (summary !== null) {
            compacted = {
              messages: [
                { role: 'system', content: `[会话摘要]\n${summary}`, at: Date.now() },
                ...plan.kept,
              ],
              dropped: plan.dropped.length,
            }
            summarized = true
          } else {
            compacted = compactToKeep(transcript, autocompact.keepMessages)
          }

          transcript.length = 0
          transcript.push(...compacted.messages)
        }
      }

      if (compacted.dropped > 0 && !compactNotified) {
        compactNotified = true
        const source = metric.source === 'usage' ? '真实用量' : '估算 token'
        yield {
          type: 'text',
          text: summarized
            ? `\n[compact] 按${source}把较早的 ${compacted.dropped} 条消息压缩成摘要\n`
            : `\n[compact] 摘要失败，按${source}丢弃较早的 ${compacted.dropped} 条消息\n`,
        }
      }

      const requestMessages =
        systemText.length === 0
          ? compacted.messages
          : [{ role: 'system', content: systemText }, ...compacted.messages]

      const stream = model.stream(
        'stream',
        {
          messages: requestMessages,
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

        if (chunk.type === 'thinking') {
          yield { type: 'thinking', text: chunk.text }
          continue
        }

        if (chunk.type === 'tool_call') {
          calls.push(chunk.call)
          continue
        }

        if (chunk.type === 'usage') {
          sessionTokens += chunk.inputTokens + chunk.outputTokens
          lastInputTokens = chunk.inputTokens
          lastContextWindow = chunk.contextWindow
          try {
            await events.call('publish', {
              topic: 'usage',
              payload: {
                at: Date.now(),
                sessionId: sessionId ?? '',
                model: modelName,
                inputTokens: chunk.inputTokens,
                outputTokens: chunk.outputTokens,
                contextWindow: chunk.contextWindow,
              },
            })
          } catch {
            // 用量事件发不出去不该阻断回答
          }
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
        const message: TimedMessage = { role: 'assistant', content: answer, at: Date.now() }
        transcript.push(message)
        await record(message)
        appendAutoMemory(`用户：${userText.slice(0, 120)}；回答：${answer.slice(0, 120)}`)

        const stopHook = runHooks(hooks, { event: 'Stop', cwd: process.cwd() })
        if (stopHook.output.length > 0) {
          yield { type: 'text', text: `\n[hook] ${stopHook.output}` }
        }
        return
      }

      const assistantMessage: TimedMessage = {
        role: 'assistant',
        content: answer,
        toolCalls: calls,
        at: Date.now(),
      }
      transcript.push(assistantMessage)
      await record(assistantMessage)

      for (const call of calls) {
        const info = list.find((tool) => tool.name === call.name)
        const isAgent = call.name === 'agent'
        const isSkill = call.name === 'skill'
        const isAsk = call.name === 'ask'
        const startedAt = Date.now()
        const preHook = runHooks(hooks, {
          event: 'PreToolUse',
          tool: call.name,
          args: JSON.stringify(call.args),
          cwd: process.cwd(),
        })

        try {
          await events.call('publish', {
            topic: 'tool.before',
            payload: {
              name: call.name,
              kind: info?.kind ?? (isAgent ? 'network' : isSkill || isAsk ? 'read' : 'unknown'),
              sessionId: sessionId ?? '',
              model: modelName,
            },
          })
        } catch {
          // 事件发不出去不该阻断工具执行
        }

        let output: string
        if (preHook.blocked) {
          output = `hook 阻止了 ${call.name}：${preHook.output}`
        } else if (isAgent) {
          const args = call.args as { task?: unknown }
          const task = typeof args.task === 'string' ? args.task : ''
          output =
            task.trim().length === 0
              ? '子代理需要 task 参数。下一步：把任务写进 task 字段'
              : await runSubagent(task, context.signal)
        } else if (isSkill) {
          const args = call.args as { name?: unknown }
          const name = typeof args.name === 'string' ? args.name : ''
          const skill = skills.find((entry) => entry.name === name)
          output =
            skill === undefined
              ? `没有这个技能：${name}。下一步：可用技能是 ${skills.map((entry) => entry.name).join('、')}`
              : skill.body
        } else if (isAsk) {
          const args = call.args as {
            question?: unknown
            options?: unknown
            allowInput?: unknown
          }
          const question = typeof args.question === 'string' ? args.question : ''
          const options = Array.isArray(args.options)
            ? args.options.filter((item): item is string => typeof item === 'string')
            : []
          const allowInput = args.allowInput !== false

          if (question.trim().length === 0) {
            output = 'ask 需要 question 参数。下一步：把问题写进 question'
          } else {
            const id = `ask-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
            const valuePromise = new Promise<string>((resolve) => {
              const onAbort = (): void => {
                pendingAsks.delete(id)
                resolve('（已取消）')
              }
              context.signal.addEventListener('abort', onAbort, { once: true })
              pendingAsks.set(id, (value) => {
                context.signal.removeEventListener('abort', onAbort)
                resolve(value)
              })
            })

            yield { type: 'ask', id, question, options, allowInput }
            const value = await valuePromise
            output = value.trim().length > 0 ? value : '（用户没有回答）'
          }
        } else if (info === undefined) {
          output = `没有这个工具：${call.name}。下一步：只调用列表里的工具`
        } else {
          const verdict = (await policy.call('decide', {
            tool: { name: call.name, kind: info.kind },
            args: call.args,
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

        if (!preHook.blocked) {
          const postHook = runHooks(hooks, {
            event: 'PostToolUse',
            tool: call.name,
            args: JSON.stringify(call.args),
            cwd: process.cwd(),
          })
          if (postHook.output.length > 0) output += `\n[hook] ${postHook.output}`
        }

        try {
          await events.call('publish', {
            topic: 'tool.after',
            payload: {
              name: call.name,
              output: output.slice(0, 200),
              ms: Date.now() - startedAt,
              sessionId: sessionId ?? '',
              model: modelName,
            },
          })
        } catch {
          // 同上：诊断断线不影响主流程
        }

        yield { type: 'tool', name: call.name, output }
        const toolMessage: TimedMessage = {
          role: 'tool',
          content: output,
          toolCallId: call.id,
          toolName: call.name,
          at: Date.now(),
        }
        transcript.push(toolMessage)
        await record(toolMessage)
      }
    }

    const stopHook = runHooks(hooks, { event: 'Stop', cwd: process.cwd() })
    if (stopHook.output.length > 0) {
      yield { type: 'text', text: `\n[hook] ${stopHook.output}` }
    }

    yield { type: 'text', text: '\n（工具调用次数达到上限，先停在这里）' }
  }

  async function sessionBackends(): Promise<{ available: string[]; default: string }> {
    if (!(await supports('backends'))) return { available: [], default: '' }

    const info = (await session.call('backends', {})) as {
      available?: unknown
      default?: unknown
    } | null
    const available = Array.isArray(info?.available)
      ? info.available.filter((value): value is string => typeof value === 'string')
      : []

    return { available, default: typeof info?.default === 'string' ? info.default : '' }
  }

  async function convertSession(input: {
    readonly sessionId: string
    readonly storage: string
  }): Promise<{
    readonly sessionId: string
    readonly from: string
    readonly to: string
    readonly records: number
    readonly converted: boolean
  }> {
    if (!(await supports('convert'))) {
      throw new Error('当前会话存储不支持格式转换。下一步：安装 session-router 和两种存储插件')
    }
    return (await session.call('convert', input)) as {
      sessionId: string
      from: string
      to: string
      records: number
      converted: boolean
    }
  }

  async function sessionStorage(): Promise<{ readonly storage: string | null }> {
    if (!(await supports('storageOf'))) return { storage: null }
    const id = await ensureSession()
    const info = (await session.call('storageOf', { sessionId: id })) as {
      storage?: unknown
    } | null
    return { storage: typeof info?.storage === 'string' ? info.storage : null }
  }

  function skills(): Array<{ readonly name: string; readonly description: string }> {
    return loadSkills().map(({ name, description }) => ({ name, description }))
  }

  function hooks(): { readonly config: Record<string, readonly { readonly matcher?: string; readonly command: string }[]>; readonly warnings: readonly string[] } {
    const loaded = loadHooks()
    return { config: loaded.config, warnings: loaded.warnings }
  }

  return {
    turn,
    info,
    sessions,
    resume,
    answer,
    clear,
    compact,
    history,
    recap,
    rewind,
    sessionBackends,
    convertSession,
    sessionStorage,
    sessionExists,
    sessionStatus,
    setWorkspace,
    skills,
    hooks,
  }
}
