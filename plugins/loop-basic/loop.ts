import fs from 'node:fs'
import path from 'node:path'

import type { Client } from '../../sdk/src/index.ts'
import { xationHome } from '../../sdk/src/index.ts'
import { loadGoal, saveGoal, type Goal } from './goal.ts'
import { judgeGoal } from './goal-judge.ts'
import type {
  ChatMessage,
  EffortLevel,
  ImageAttachment,
  ModelChunk,
  ToolCall,
} from './contracts/chat-model/types.ts'
import type {
  SessionUsage,
  SessionWorked,
} from './contracts/session/types.ts'
import {
  appendAutoMemory,
  expandCommand,
  loadAgents,
  loadAutoMemory,
  loadCommands,
  loadMemory,
  loadSkills,
  skillToolDescription,
} from './extensions.ts'
import type { AgentDefinition, Skill } from './extensions.ts'
import { AsyncEventQueue } from './event-queue.ts'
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
import { loopCopy } from './copy.ts'
import type { LoopLanguage } from './copy.ts'

type TimedMessage = ChatMessage & {
  readonly at?: number
  readonly usage?: SessionUsage
  readonly worked?: SessionWorked
}

interface PersistedUsage {
  readonly sessionTokens: number
  readonly lastInputTokens: number
  readonly lastContextWindow: number
}

function persistedUsage(records: readonly TimedMessage[]): PersistedUsage | null {
  let found = false
  let sessionTokens = 0
  let lastInputTokens = 0
  let lastContextWindow = 0

  for (const record of records) {
    if (record.usage === undefined) continue
    found = true
    sessionTokens += record.usage.inputTokens + record.usage.outputTokens
    lastInputTokens = record.usage.inputTokens
    lastContextWindow = record.usage.contextWindow
  }

  return found ? { sessionTokens, lastInputTokens, lastContextWindow } : null
}

function modelMessage(message: TimedMessage): ChatMessage {
  return {
    role: message.role,
    content: message.content,
    ...(message.images === undefined ? {} : { images: message.images }),
    ...(message.toolCalls === undefined ? {} : { toolCalls: message.toolCalls }),
    ...(message.toolCallId === undefined ? {} : { toolCallId: message.toolCallId }),
    ...(message.toolName === undefined ? {} : { toolName: message.toolName }),
  }
}

export interface TurnPayload {
  readonly text: string
  readonly images?: readonly ImageAttachment[]
  readonly effort?: EffortLevel
  readonly autocompact?: AutocompactInput
  readonly language?: LoopLanguage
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
  readonly records: readonly TimedMessage[]
}

interface ToolInfo {
  readonly name: string
  readonly kind: 'read' | 'edit' | 'execute' | 'network'
  readonly description: string
  readonly parameters: Record<string, unknown>
}

const MAX_AGENT_RECORDS = 50
const MAX_IMAGES = 4
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_IMAGE_TOTAL_BYTES = 10 * 1024 * 1024
const IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])

function normalizeImages(input: unknown): ImageAttachment[] {
  if (input === undefined) return []
  if (!Array.isArray(input)) {
    throw new Error('图片附件格式不对。下一步：传入图片数组')
  }
  if (input.length > MAX_IMAGES) {
    throw new Error(`一次最多附带 ${MAX_IMAGES} 张图片。下一步：减少图片数量后重试`)
  }

  let totalBytes = 0
  return input.map((value, index) => {
    if (value === null || typeof value !== 'object') {
      throw new Error(`第 ${index + 1} 张图片格式不对。下一步：提供 MIME 类型和 base64 数据`)
    }
    const record = value as Record<string, unknown>
    const mimeType = typeof record['mimeType'] === 'string' ? record['mimeType'] : ''
    const data = typeof record['data'] === 'string' ? record['data'] : ''
    if (!IMAGE_MIME_TYPES.has(mimeType)) {
      throw new Error(
        `第 ${index + 1} 张图片格式不支持：${mimeType || '未知'}。下一步：改用 PNG、JPEG、WebP 或 GIF`,
      )
    }
    if (data.length === 0 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      throw new Error(`第 ${index + 1} 张图片数据不是合法 base64。下一步：重新读取图片后重试`)
    }
    const bytes = Buffer.from(data, 'base64').byteLength
    if (bytes > MAX_IMAGE_BYTES) {
      throw new Error(
        `第 ${index + 1} 张图片超过 ${MAX_IMAGE_BYTES} 字节。下一步：压缩或裁剪图片后重试`,
      )
    }
    totalBytes += bytes
    if (totalBytes > MAX_IMAGE_TOTAL_BYTES) {
      throw new Error(`图片总大小超过 ${MAX_IMAGE_TOTAL_BYTES} 字节。下一步：减少图片数量或压缩图片后重试`)
    }
    const name =
      typeof record['name'] === 'string' && record['name'].trim().length > 0
        ? record['name'].trim().slice(0, 200)
        : undefined
    return {
      mimeType: mimeType as ImageAttachment['mimeType'],
      data,
      ...(name === undefined ? {} : { name }),
    }
  })
}

function agentTool(agents: readonly AgentDefinition[]) {
  const roles = agents.map((agent) => `${agent.name}（${agent.description}）`).join('；')
  return {
    name: 'agent',
    description: `启动能使用工作区工具的隔离子代理；可用角色：${roles}。传 tasks 可并行执行多个任务`,
    parameters: {
      type: 'object',
      properties: {
        task: { type: 'string', description: '交给子代理的一项任务' },
        tasks: {
          type: 'array',
          items: { type: 'string' },
          description: '并行交给子代理的多项任务',
        },
        name: {
          type: 'string',
          description: '子代理角色名；省略时使用 general',
        },
      },
    },
  } as const
}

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
  interface AgentRecord {
    readonly id: string
    readonly name: string
    readonly task: string
    readonly startedAt: number
    status: 'running' | 'done' | 'failed' | 'cancelled'
    steps: number
    readonly controller: AbortController
  }

  const transcript: TimedMessage[] = []
  const pendingAsks = new Map<string, (value: string) => void>()
  const agentRecords = new Map<string, AgentRecord>()
  let sessionId: string | null = null
  let runningGoal: AbortController | null = null
  let resumed = false
  let sessionTokens = 0
  let lastInputTokens = 0
  let lastContextWindow = 0
  let describedContextWindow = 0
  let warnedNoContextWindow = false
  let sessionMethods: readonly string[] | null = null
  let agentCounter = 0

  function waitForAnswer(
    id: string,
    signal: AbortSignal,
    cancelled: string,
  ): Promise<string> {
    if (signal.aborted) return Promise.resolve(cancelled)
    return new Promise<string>((resolve) => {
      const onAbort = (): void => {
        pendingAsks.delete(id)
        resolve(cancelled)
      }
      signal.addEventListener('abort', onAbort, { once: true })
      pendingAsks.set(id, (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      })
    })
  }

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

  function adoptSession(data: SessionRecords): void {
    runningGoal?.abort()
    transcript.length = 0
    transcript.push(...data.records)
    sessionId = data.id
    resumed = data.records.length > 0
    const persisted = persistedUsage(data.records)
    sessionTokens = persisted?.sessionTokens ?? estimateMessageTokens(data.records)
    lastInputTokens = persisted?.lastInputTokens ?? 0
    lastContextWindow = persisted?.lastContextWindow ?? 0
  }

  async function ensureSession(): Promise<string> {
    if (sessionId !== null) return sessionId

    const wanted = process.env['XATION_RESUME'] ?? ''

    if (wanted === 'latest') {
      const ref = (await session.call('latest', {})) as { id: string } | null
      if (ref !== null) {
        const data = (await session.call('load', { sessionId: ref.id })) as SessionRecords | null
        if (data !== null) adoptSession(data)
      }
    } else if (wanted.length > 0) {
      const data = (await session.call('load', { sessionId: wanted })) as SessionRecords | null
      if (data !== null) adoptSession(data)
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

  function pruneAgentRecords(): void {
    if (agentRecords.size <= MAX_AGENT_RECORDS) return
    const finished = [...agentRecords.values()]
      .filter((record) => record.status !== 'running')
      .sort((left, right) => left.startedAt - right.startedAt)
    for (const record of finished.slice(0, agentRecords.size - MAX_AGENT_RECORDS)) {
      agentRecords.delete(record.id)
    }
  }

  function createAgentRecord(
    name: string,
    task: string,
    controller: AbortController,
  ): AgentRecord {
    agentCounter += 1
    const record: AgentRecord = {
      id: `agent-${agentCounter}`,
      name,
      task: task.replace(/\s+/g, ' ').slice(0, 180),
      startedAt: Date.now(),
      status: 'running',
      steps: 0,
      controller,
    }
    agentRecords.set(record.id, record)
    pruneAgentRecords()
    return record
  }

  function agentList(): Array<{
    readonly id: string
    readonly name: string
    readonly task: string
    readonly status: AgentRecord['status']
    readonly startedAt: number
    readonly steps: number
  }> {
    return [...agentRecords.values()]
      .sort((left, right) => left.startedAt - right.startedAt)
      .map((record) => ({
        id: record.id,
        name: record.name,
        task: record.task,
        status: record.status,
        startedAt: record.startedAt,
        steps: record.steps,
      }))
  }

  function cancelAgentRecord(input: { readonly id?: string }): { readonly cancelled: number } {
    const wanted = input.id?.trim() ?? ''
    if (wanted.length === 0 || wanted === 'all') {
      let cancelled = 0
      for (const record of agentRecords.values()) {
        if (record.status !== 'running') continue
        record.status = 'cancelled'
        record.controller.abort()
        cancelled += 1
      }
      return { cancelled }
    }

    const record = agentRecords.get(wanted)
    if (record === undefined) {
      throw new Error(`没有这个子代理：${wanted}。下一步：用 /agents 查看当前任务`)
    }
    if (record.status !== 'running') return { cancelled: 0 }
    record.status = 'cancelled'
    record.controller.abort()
    return { cancelled: 1 }
  }

  function agentDescriptors(
    definition: AgentDefinition,
    sources: readonly ToolInfo[],
    skills: readonly Skill[],
  ): readonly {
    readonly name: string
    readonly description: string
    readonly parameters: Record<string, unknown>
  }[] {
    const allowed = (name: string): boolean =>
      definition.tools === undefined ||
      definition.tools.includes('*') ||
      definition.tools.includes(name)
    const descriptors = sources
      .filter((source) => allowed(source.name))
      .map(({ name, description, parameters }) => ({ name, description, parameters }))
    if (skills.length > 0 && allowed('skill')) {
      descriptors.push({
        name: 'skill',
        description: skillToolDescription(skills),
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: '技能名' },
          },
          required: ['name'],
        },
      })
    }
    return descriptors
  }

  async function runAgentTask(
    definition: AgentDefinition,
    task: string,
    parentSignal: AbortSignal,
    options: {
      readonly sources: readonly ToolInfo[]
      readonly skills: readonly Skill[]
      readonly hooks: ReturnType<typeof loadHooks>
      readonly copy: ReturnType<typeof loopCopy>
      readonly effort?: EffortLevel
      readonly modelName: string
      readonly emit: (event: unknown) => void
      readonly onUsage: (usage: {
        readonly inputTokens: number
        readonly outputTokens: number
      }) => void
      readonly requestApproval: (event: unknown, signal: AbortSignal) => Promise<string>
    },
  ): Promise<string> {
    const controller = new AbortController()
    const onParentAbort = (): void => controller.abort()
    if (parentSignal.aborted) controller.abort()
    parentSignal.addEventListener('abort', onParentAbort, { once: true })

    const record = createAgentRecord(definition.name, task, controller)
    const descriptors = agentDescriptors(definition, options.sources, options.skills)
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: [
          definition.body,
          '',
          '你可以调用提供的工具。只执行与任务相关的操作；不要调用其他子代理。',
          '完成后直接给出结论、修改内容、验证结果和未解决问题。',
        ].join('\n'),
      },
      { role: 'user', content: task },
    ]

    options.emit({
      type: 'agent',
      phase: 'start',
      id: record.id,
      name: definition.name,
      task: record.task,
    })

    let answer = ''
    let status: AgentRecord['status'] = 'done'
    let step = 0

    try {
      while (true) {
        if (controller.signal.aborted) break
        step += 1
        record.steps = step
        let stepAnswer = ''
        const calls: ToolCall[] = []
        const stream = model.stream(
          'stream',
          {
            messages,
            tools: descriptors,
            ...(options.effort === undefined ? {} : { effort: options.effort }),
          },
          { signal: controller.signal },
        ) as AsyncIterable<ModelChunk>

        for await (const chunk of stream) {
          if (controller.signal.aborted) break
          if (chunk.type === 'text') {
            stepAnswer += chunk.text
            options.emit({
              type: 'agent',
              phase: 'delta',
              id: record.id,
              name: definition.name,
              text: chunk.text,
            })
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
            options.onUsage({
              inputTokens: chunk.inputTokens,
              outputTokens: chunk.outputTokens,
            })
            try {
              await events.call('publish', {
                topic: 'usage',
                payload: {
                  at: Date.now(),
                  sessionId: sessionId ?? '',
                  model: options.modelName,
                  inputTokens: chunk.inputTokens,
                  outputTokens: chunk.outputTokens,
                  contextWindow: chunk.contextWindow,
                },
              })
            } catch {
              // 子代理用量事件发不出去不阻断主任务。
            }
            options.emit({
              type: 'usage',
              inputTokens: chunk.inputTokens,
              outputTokens: chunk.outputTokens,
              contextWindow: chunk.contextWindow,
              sessionTokens,
            })
            continue
          }
          if (chunk.type === 'done') break
        }

        if (controller.signal.aborted) break
        if (calls.length === 0) {
          answer = stepAnswer.trim()
          break
        }

        messages.push({
          role: 'assistant',
          content: stepAnswer,
          toolCalls: calls,
        })

        for (const call of calls) {
          if (controller.signal.aborted) break
          let output = ''
          const callArgs =
            call.args !== null &&
            typeof call.args === 'object' &&
            !Array.isArray(call.args)
              ? (call.args as Record<string, unknown>)
              : {}
          const allowed =
            definition.tools === undefined ||
            definition.tools.includes('*') ||
            definition.tools.includes(call.name)
          const preHook = runHooks(options.hooks, {
            event: 'PreToolUse',
            tool: call.name,
            args: JSON.stringify(callArgs),
            cwd: process.cwd(),
          })

          if (preHook.blocked) {
            output = options.copy.toolHookBlocked(call.name, preHook.output)
          } else if (call.name === 'skill') {
            const skillName = String(callArgs['name'] ?? '')
            const skill = options.skills.find((entry) => entry.name === skillName)
            output =
              skill === undefined
                ? options.copy.skillMissing(
                    skillName,
                    options.skills.map((entry) => entry.name).join(', '),
                  )
                : skill.body
          } else {
            const info = options.sources.find((entry) => entry.name === call.name)
            if (info === undefined) {
              output = options.copy.unknownTool(call.name)
            } else if (!allowed) {
              output = options.copy.agentToolNotAllowed(definition.name, call.name)
            } else {
              const verdict = (await policy.call('decide', {
                tool: { name: call.name, kind: info.kind },
                args: callArgs,
                context: `子代理 ${definition.name} 的任务：${task.slice(0, 1200)}`,
                scope: `${sessionId ?? ''}\u0000${process.cwd()}`,
              })) as Verdict

              let permitted = verdict.decision === 'allow'
              if (verdict.decision === 'deny') {
                output = options.copy.denied(verdict.reason)
              } else if (verdict.decision === 'ask') {
                const approvalId = `approval-${record.id}-${Date.now()}`
                const choice = await options.requestApproval(
                  {
                    type: 'approval',
                    id: approvalId,
                    tool: call.name,
                    kind: info.kind,
                    args: callArgs,
                    reason: `子代理 ${definition.name}：${verdict.reason}`,
                  },
                  controller.signal,
                )
                if (controller.signal.aborted) break
                if (choice === 'allow' || choice === 'allow-session') {
                  if (choice === 'allow-session') {
                    await policy.call('allowForSession', {
                      name: call.name,
                      kind: info.kind,
                      args: callArgs,
                      scope: `${sessionId ?? ''}\u0000${process.cwd()}`,
                    })
                  }
                  permitted = true
                } else {
                  output = options.copy.deniedByUser(call.name)
                }
              }

              if (controller.signal.aborted) break
              if (permitted) {
                try {
                  output = String(
                    await tools.call('call', { name: call.name, args: callArgs }),
                  )
                } catch (error) {
                  output = options.copy.toolFailed(
                    error instanceof Error ? error.message : String(error),
                  )
                }
              }
            }
          }

          if (!preHook.blocked) {
            const postHook = runHooks(options.hooks, {
              event: 'PostToolUse',
              tool: call.name,
              args: JSON.stringify(callArgs),
              cwd: process.cwd(),
            })
            if (postHook.output.length > 0) output += `\n[hook] ${postHook.output}`
          }

          options.emit({
            type: 'agent',
            phase: 'tool',
            id: record.id,
            name: definition.name,
            tool: call.name,
            output: output.slice(0, 2000),
          })
          messages.push({
            role: 'tool',
            content: output,
            toolCallId: call.id,
            toolName: call.name,
          })
        }
      }

      if (controller.signal.aborted || record.status === 'cancelled') {
        status = 'cancelled'
        answer = options.copy.agentCancelled
      } else if (answer.length === 0) {
        status = 'failed'
        answer = options.copy.subagentNoAnswer
      }
    } catch (error) {
      if (controller.signal.aborted || record.status === 'cancelled') {
        status = 'cancelled'
        answer = options.copy.agentCancelled
      } else {
        status = 'failed'
        answer = options.copy.toolFailed(
          error instanceof Error ? error.message : String(error),
        )
      }
    } finally {
      parentSignal.removeEventListener('abort', onParentAbort)
      if (record.status === 'running') record.status = status
      options.emit({
        type: 'agent',
        phase: 'end',
        id: record.id,
        name: definition.name,
        status: record.status,
        output: answer.slice(0, 2000),
      })
    }

    return answer.trim().length > 0 ? answer : options.copy.subagentNoAnswer
  }

  async function* runAgentGroup(
    rawArgs: unknown,
    parentSignal: AbortSignal,
    options: {
      readonly definitions: readonly AgentDefinition[]
      readonly sources: readonly ToolInfo[]
      readonly skills: readonly Skill[]
      readonly hooks: ReturnType<typeof loadHooks>
      readonly copy: ReturnType<typeof loopCopy>
      readonly effort?: EffortLevel
      readonly modelName: string
      readonly onUsage: (usage: {
        readonly inputTokens: number
        readonly outputTokens: number
      }) => void
    },
  ): AsyncGenerator<unknown, string> {
    const args =
      rawArgs !== null && typeof rawArgs === 'object'
        ? (rawArgs as { task?: unknown; tasks?: unknown; name?: unknown })
        : {}
    const requestedName =
      typeof args.name === 'string' && args.name.trim().length > 0
        ? args.name.trim()
        : 'general'
    const definition = options.definitions.find((entry) => entry.name === requestedName)
    if (definition === undefined) {
      return options.copy.agentUnknown(
        requestedName,
        options.definitions.map((entry) => entry.name).join(', '),
      )
    }

    const tasks: string[] = []
    if (typeof args.task === 'string' && args.task.trim().length > 0) {
      tasks.push(args.task.trim())
    }
    if (Array.isArray(args.tasks)) {
      for (const value of args.tasks) {
        if (typeof value === 'string' && value.trim().length > 0) tasks.push(value.trim())
      }
    }
    if (tasks.length === 0) return options.copy.subagentMissingTask

    const queue = new AsyncEventQueue<unknown>()
    const outputs = new Array<string>(tasks.length).fill('')
    let approvalTail = Promise.resolve()

    const requestApproval = async (
      event: unknown,
      signal: AbortSignal,
    ): Promise<string> => {
      let release: () => void = () => {}
      const current = new Promise<void>((resolve) => {
        release = resolve
      })
      const previous = approvalTail
      approvalTail = previous.then(() => current)
      await previous
      try {
        const approval = event as { id?: unknown }
        const id = String(approval.id ?? '')
        const answer = waitForAnswer(id, signal, 'deny')
        queue.push(event)
        return await answer
      } finally {
        release()
      }
    }

    const running = tasks.map((task, index) =>
      runAgentTask(definition, task, parentSignal, {
        sources: options.sources,
        skills: options.skills,
        hooks: options.hooks,
        copy: options.copy,
        ...(options.effort === undefined ? {} : { effort: options.effort }),
        modelName: options.modelName,
        emit: (event) => queue.push(event),
        onUsage: options.onUsage,
        requestApproval,
      }).then((output) => {
        outputs[index] = output
      }),
    )

    void Promise.allSettled(running).then(() => queue.close())

    for await (const event of queue) {
      if (parentSignal.aborted) {
        cancelAgentRecord({})
        break
      }
      yield event
    }

    await Promise.allSettled(running)
    const combined = outputs.filter((output) => output.trim().length > 0).join('\n\n---\n\n')
    return combined.length > 0 ? combined : options.copy.subagentNoAnswer
  }

  async function info(): Promise<{ id: string; resumed: boolean; messages: number; tokens: number }> {
    return { id: await ensureSession(), resumed, messages: transcript.length, tokens: sessionTokens }
  }

  function transcriptText(messages: readonly ChatMessage[]): string {
    return messages
      .map((message) => {
        const name = message.toolName === undefined ? '' : `(${message.toolName})`
        const images =
          (message.images?.length ?? 0) === 0
            ? ''
            : ` [图片 ${message.images?.length ?? 0} 张]`
        return `${message.role}${name}${images}: ${message.content.slice(0, 2000)}`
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
    runningGoal?.abort()
    sessionId = newId
    resumed = false
    const persisted = persistedUsage(kept)
    sessionTokens = persisted?.sessionTokens ?? estimateMessageTokens(kept)
    lastInputTokens = persisted?.lastInputTokens ?? 0
    lastContextWindow = persisted?.lastContextWindow ?? 0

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
    runningGoal?.abort()
    process.chdir(target)
    process.env['XATION_WORKSPACE'] = target
    return { workspace: target }
  }

  async function clear(input: { readonly storage?: string } = {}): Promise<{ readonly id: string }> {
    runningGoal?.abort()
    transcript.length = 0
    sessionId = await newSession(input.storage ?? preferredStorage())
    resumed = false
    sessionTokens = 0
    lastInputTokens = 0
    lastContextWindow = 0
    return { id: sessionId }
  }

  async function compact(signal?: AbortSignal): Promise<{
    readonly dropped: number
    readonly messages: number
    readonly summarized: boolean
  }> {
    signal?.throwIfAborted()
    const plan = splitForCompaction(transcript, compactionOptions().keepMessages)
    if (plan.dropped.length === 0) {
      return { dropped: 0, messages: transcript.length, summarized: false }
    }

    const summary = await summarize(plan.dropped, signal)
    // 取消不能进入摘要失败时的丢弃分支。
    signal?.throwIfAborted()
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

  function history(): TimedMessage[] {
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
      const previewText =
        (firstUser?.content ?? '').trim().length > 0
          ? (firstUser?.content ?? '')
          : (firstUser?.images?.length ?? 0) > 0
            ? '[图片]'
            : ''
      const storage = typeof ref.storage === 'string' ? ref.storage : undefined
      summaries.push({
        id: ref.id,
        messages: data.records.length,
        at: last?.at ?? 0,
        preview: previewText.replace(/\s+/g, ' ').slice(0, 60),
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

    adoptSession(data)
    return data
  }

  async function* turn(payload: TurnPayload, context: TurnContext): AsyncGenerator<unknown> {
    const command = /^\/goal(?:\s+([\s\S]*))?$/.exec(payload.text.trim())
    const copy = loopCopy(payload.language ?? 'en')
    const notice = (text: string) => ({ type: 'text', text: `\n${text}\n` })
    if (!command) {
      if (runningGoal !== null) yield notice(copy.goalBusy)
      else yield* singleTurn(payload, context)
      return
    }

    const arg = (command[1] ?? '').trim()
    const scope = [xationHome(), await ensureSession(), workspaceDir()] as const
    if (context.signal.aborted) return
    const save = (goal: Goal | null) => {
      try {
        saveGoal(...scope, goal)
      } catch (cause) {
        throw new TypeError(copy.goalStorage, { cause })
      }
    }
    if (arg === 'clear') {
      runningGoal?.abort()
      save(null)
      yield notice(copy.goalCleared)
      return
    }

    let goal: Goal | null
    if (!arg || arg === 'resume') {
      try {
        goal = loadGoal(...scope)
      } catch (cause) {
        throw new TypeError(copy.goalStorage, { cause })
      }
      if (!goal) {
        yield notice(copy.goalNone)
        return
      }
      if (goal.done || !arg) {
        yield notice(goal.done ? `${goal.text}\n${copy.goalMet(goal.reason)}` :
          [copy.goalStatus(goal.text, goal.rounds, runningGoal !== null), goal.reason].filter(Boolean).join('\n'))
        return
      }
    } else {
      goal = { text: arg, done: false, rounds: 0, reason: '' }
    }
    if (runningGoal !== null) {
      yield notice(copy.goalBusy)
      return
    }
    save(goal)
    const controller = new AbortController()
    runningGoal = controller
    const signal = AbortSignal.any([controller.signal, context.signal])
    const { images, ...options } = payload
    let text = arg === 'resume' ? copy.goalPrompt(goal.text) : goal.text
    let attachments = images
    try {
      while (!signal.aborted) {
        const complete = yield* singleTurn({
          ...options, text, ...(attachments === undefined ? {} : { images: attachments }),
        }, { signal })
        if (signal.aborted) return
        const check: Awaited<ReturnType<typeof judgeGoal>> = complete
          ? await judgeGoal(model, goal.text, transcriptText(transcript.slice(-16)), copy.language, signal)
          : { verdict: null, usage: null }
        const { verdict, usage } = check
        if (signal.aborted) return
        if (usage) {
          sessionTokens += usage.inputTokens + usage.outputTokens
          yield { ...usage, type: 'usage', sessionTokens }
        }
        if (signal.aborted) return
        goal = {
          text: goal.text, rounds: goal.rounds + 1, done: verdict?.decision === 'met',
          reason: verdict?.reason ?? (complete ? copy.goalFailed : copy.goalInterrupted),
        }
        save(goal)
        if (verdict?.decision !== 'continue') {
          yield notice(goal.done ? copy.goalMet(goal.reason) : copy.goalPaused(goal.reason))
          return
        }
        yield notice(copy.goalContinue)
        text = copy.goalPrompt(goal.text)
        attachments = undefined
      }
    } finally {
      runningGoal = null
    }
  }

  async function* singleTurn(
    payload: TurnPayload,
    context: TurnContext,
  ): AsyncGenerator<unknown, boolean | void> {
    const copy = loopCopy(payload.language ?? 'en')
    let blocked = false
    const turnStartedAt = Date.now()
    let turnOutputTokens = 0
    const interrupt = (): {
      readonly type: 'interrupted'
      readonly durationMs: number
      readonly tokens: number
    } => ({
      type: 'interrupted',
      durationMs: Math.max(0, Date.now() - turnStartedAt),
      tokens: turnOutputTokens,
    })
    await ensureSession()
    const memory = [loadMemory(), loadAutoMemory()].filter((part) => part.length > 0).join('\n\n')
    const skills = loadSkills()
    const agentDefinitions = loadAgents()
    const hooks = loadHooks()
    let userText = runningGoal ? payload.text : expandCommand(payload.text, loadCommands())
    const promptHook = runHooks(hooks, {
      event: 'UserPromptSubmit',
      prompt: userText,
      cwd: process.cwd(),
    })

    if (promptHook.blocked) {
      yield { type: 'text', text: copy.promptHookBlocked(promptHook.output) }
      return
    }

    if (promptHook.output.length > 0) {
      userText = `${userText}\n\n[hook]\n${promptHook.output}`
    }

    const images = normalizeImages(payload.images)
    const userMessage: TimedMessage = {
      role: 'user',
      content: userText,
      ...(images.length === 0 ? {} : { images }),
      at: Date.now(),
    }
    transcript.push(userMessage)
    await record(userMessage)

    const list = (await tools.call('list', {})) as ToolInfo[]
    const descriptors = [
      ...list.map(({ name, description, parameters }) => ({
        name,
        description,
        parameters,
      })),
      agentTool(agentDefinitions),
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

    let modelName = copy.defaultModel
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

    while (true) {
      if (context.signal.aborted) {
        yield interrupt()
        return
      }
      const calls: ToolCall[] = []
      let answer = ''
      let callUsage: SessionUsage | null = null
      let stopped = false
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
          text: copy.compactNoWindow,
        }
      }

      let compacted = { messages: [...transcript], dropped: 0 }
      let summarized = false

      if (shouldAutocompact(metric, autocompact)) {
        const plan = splitForCompaction(transcript, autocompact.keepMessages)
        if (plan.dropped.length > 0) {
          yield { type: 'compaction', phase: 'start' }
          const summary = await summarize(plan.dropped, context.signal)
          if (context.signal.aborted) {
            yield { type: 'compaction', phase: 'interrupted' }
            yield interrupt()
            return
          }

          if (summary !== null) {
            compacted = {
              messages: [
                {
                  role: 'system',
                  content: `${copy.sessionSummaryTitle}\n${summary}`,
                  at: Date.now(),
                },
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

      if (compacted.dropped > 0) {
        const source =
          metric.source === 'usage'
            ? copy.compactSourceUsage
            : copy.compactSourceEstimate
        const text = summarized
          ? copy.compactSummarized(source, compacted.dropped)
          : copy.compactDropped(source, compacted.dropped)
        yield { type: 'compaction', phase: summarized ? 'done' : 'failed', text }
      }

      const modelMessages = compacted.messages.map(modelMessage)
      const requestMessages =
        systemText.length === 0
          ? modelMessages
          : [{ role: 'system' as const, content: systemText }, ...modelMessages]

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
        if (context.signal.aborted) {
          yield interrupt()
          return
        }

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
          callUsage = {
            inputTokens: chunk.inputTokens,
            outputTokens: chunk.outputTokens,
            contextWindow: chunk.contextWindow,
          }
          turnOutputTokens += chunk.outputTokens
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

        stopped = chunk.type === 'done' && chunk.reason === 'stop'
        break
      }

      if (calls.length === 0) {
        const completedAt = Date.now()
        const worked: SessionWorked = {
          durationMs: Math.max(0, completedAt - turnStartedAt),
          tokens: turnOutputTokens,
        }
        const message: TimedMessage = {
          role: 'assistant',
          content: answer,
          at: completedAt,
          ...(callUsage === null ? {} : { usage: callUsage }),
          worked,
        }
        transcript.push(message)
        await record(message)
        appendAutoMemory(`用户：${userText.slice(0, 120)}；回答：${answer.slice(0, 120)}`)

        const stopHook = runHooks(hooks, { event: 'Stop', cwd: process.cwd() })
        if (stopHook.output.length > 0) {
          yield { type: 'text', text: `\n[hook] ${stopHook.output}` }
        }
        yield { type: 'worked', durationMs: worked.durationMs, tokens: worked.tokens }
        return stopped && !blocked && !stopHook.blocked && answer.trim().length > 0
      }

      const assistantMessage: TimedMessage = {
        role: 'assistant',
        content: answer,
        toolCalls: calls,
        at: Date.now(),
        ...(callUsage === null ? {} : { usage: callUsage }),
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

        let output = ''
        let askQuestion: string | undefined
        if (preHook.blocked) {
          blocked = true
          output = copy.toolHookBlocked(call.name, preHook.output)
        } else if (isAgent) {
          output = yield* runAgentGroup(call.args, context.signal, {
            definitions: agentDefinitions,
            sources: list,
            skills,
            hooks,
            copy,
            ...(payload.effort === undefined ? {} : { effort: payload.effort }),
            modelName,
            onUsage: (usage) => {
              turnOutputTokens += usage.outputTokens
            },
          })
        } else if (isSkill) {
          const args = call.args as { name?: unknown }
          const name = typeof args.name === 'string' ? args.name : ''
          const skill = skills.find((entry) => entry.name === name)
          output =
            skill === undefined
              ? copy.skillMissing(
                  name,
                  skills.map((entry) => entry.name).join(copy.language === 'zh-CN' ? '、' : ', '),
                )
              : skill.body
        } else if (isAsk) {
          const args = call.args as {
            question?: unknown
            options?: unknown
            allowInput?: unknown
          }
          const question = typeof args.question === 'string' ? args.question : ''
          askQuestion = question
          const options = Array.isArray(args.options)
            ? args.options.filter((item): item is string => typeof item === 'string')
            : []
          const allowInput = args.allowInput !== false

          if (question.trim().length === 0) {
            output = copy.askMissingQuestion
          } else {
            const id = `ask-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
            const valuePromise = waitForAnswer(id, context.signal, copy.askCancelled)
            yield { type: 'ask', id, question, options, allowInput }
            const value = await valuePromise
            if (context.signal.aborted) {
              yield interrupt()
              return
            }
            output = value.trim().length > 0 ? value : copy.askNoAnswer
          }
        } else if (info === undefined) {
          output = copy.unknownTool(call.name)
        } else {
          const approvalContext = [
            `用户请求：${userText.slice(0, 1200)}`,
            answer.trim().length > 0 ? `模型说明：${answer.slice(0, 800)}` : '',
          ]
            .filter((part) => part.length > 0)
            .join('\n')
          const verdict = (await policy.call('decide', {
            tool: { name: call.name, kind: info.kind },
            args: call.args,
            context: approvalContext,
            scope: `${sessionId ?? ''}\u0000${process.cwd()}`,
          })) as Verdict

          let allowed = verdict.decision === 'allow'
          if (verdict.decision === 'deny') {
            blocked = true
            output = copy.denied(verdict.reason)
          } else if (verdict.decision === 'ask') {
            const approvalId = `approval-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
            const answerPromise = waitForAnswer(approvalId, context.signal, 'deny')
            yield {
              type: 'approval',
              id: approvalId,
              tool: call.name,
              kind: info.kind,
              args: call.args,
              reason: verdict.reason,
            }
            const choice = await answerPromise
            if (context.signal.aborted) {
              yield interrupt()
              return
            }

            if (choice === 'allow' || choice === 'allow-session') {
              if (choice === 'allow-session') {
                await policy.call('allowForSession', {
                  name: call.name,
                  kind: info.kind,
                  args: call.args,
                  scope: `${sessionId ?? ''}\u0000${process.cwd()}`,
                })
              }
              allowed = true
            } else {
              blocked = true
              output = copy.deniedByUser(call.name)
            }
          }

          if (context.signal.aborted) {
            yield interrupt()
            return
          }
          if (allowed) {
            try {
              output = String(await tools.call('call', { name: call.name, args: call.args }))
            } catch (error) {
              output = copy.toolFailed(
                error instanceof Error ? error.message : String(error),
              )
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
          if (postHook.blocked) blocked = true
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

        yield {
          type: 'tool',
          name: call.name,
          output,
          ...(askQuestion === undefined ? {} : { question: askQuestion }),
        }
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
    agents: agentList,
    cancelAgent: cancelAgentRecord,
  }
}
