import fs from 'node:fs'
import path from 'node:path'

import type { Client } from '../../sdk/src/index.ts'
import { xationHome } from '../../sdk/src/index.ts'
import { loadGoal, resolveUnattendedApproval, saveGoal, type Goal } from './goal.ts'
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
  loadAutoMemory,
  loadCommands,
  loadMemory,
  loadSkills,
  skillToolDescription,
} from './extensions.ts'
import type { Skill } from './extensions.ts'
import {
  autocompactFrom,
  compactToKeep,
  compactionOptions,
  estimateMessageTokens,
  shouldAutocompact,
  splitForCompaction,
} from './compaction.ts'
import type { AutocompactInput } from './compaction.ts'
import { filterHooks, hookEntries, loadHooks, runHooksAsync } from './hooks.ts'
import {
  extensionStateFile,
  loadExtensionState,
  saveExtensionState,
  setExtensionEnabled,
} from './extension-state.ts'
import { buildSystemPrompt, renderSystemPrompt, workspaceDir } from './system.ts'
import type { ModeProfile } from './contracts/mode/types.ts'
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

function enabledSkills(): Skill[] {
  const state = loadExtensionState()
  return loadSkills().filter((skill) => state.skills[skill.name] !== false)
}

function enabledHooks(): ReturnType<typeof loadHooks> {
  const state = loadExtensionState()
  const disabled = new Set(
    Object.entries(state.hooks)
      .filter(([, enabled]) => enabled === false)
      .map(([id]) => id),
  )
  return filterHooks(loadHooks(), disabled)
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

// OpenAI 与 Anthropic 都要求每个 assistant tool_call 后紧跟对应的 tool 结果。
// 旧会话或异常中断可能留下缺口，发请求前统一补齐并丢弃孤立 tool 消息。
function repairToolCallMessages(
  messages: readonly TimedMessage[],
  interruptedText: string,
): TimedMessage[] {
  const repaired: TimedMessage[] = []
  let index = 0
  while (index < messages.length) {
    const message = messages[index]
    if (message === undefined) {
      index += 1
      continue
    }
    if (message.role === 'assistant' && (message.toolCalls?.length ?? 0) > 0) {
      const calls = message.toolCalls ?? []
      const callIds = new Set(calls.map((call) => call.id))
      const results = new Map<string, TimedMessage>()
      let cursor = index + 1
      while (cursor < messages.length && messages[cursor]?.role === 'tool') {
        const toolMessage = messages[cursor]
        if (
          toolMessage !== undefined &&
          toolMessage.toolCallId !== undefined &&
          callIds.has(toolMessage.toolCallId) &&
          !results.has(toolMessage.toolCallId)
        ) {
          results.set(toolMessage.toolCallId, toolMessage)
        }
        cursor += 1
      }
      repaired.push(message)
      for (const call of calls) {
        const result = results.get(call.id)
        repaired.push(
          result ?? {
            role: 'tool',
            content: interruptedText,
            toolCallId: call.id,
            toolName: call.name,
            at: message.at ?? Date.now(),
          },
        )
      }
      index = cursor
      continue
    }
    if (message.role === 'tool') {
      index += 1
      continue
    }
    repaired.push(message)
    index += 1
  }
  return repaired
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

function countTurns(records: readonly TimedMessage[]): number {
  return records.reduce((total, record) => total + Number(record.role === 'user'), 0)
}

export interface SessionSummary {
  readonly turns: number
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
    throw new Error('图片附件格式不对')
  }
  if (input.length > MAX_IMAGES) {
    throw new Error(`一次最多附带 ${MAX_IMAGES} 张图片`)
  }

  let totalBytes = 0
  return input.map((value, index) => {
    if (value === null || typeof value !== 'object') {
      throw new Error(`第 ${index + 1} 张图片格式不对`)
    }
    const record = value as Record<string, unknown>
    const mimeType = typeof record['mimeType'] === 'string' ? record['mimeType'] : ''
    const data = typeof record['data'] === 'string' ? record['data'] : ''
    if (!IMAGE_MIME_TYPES.has(mimeType)) {
      throw new Error(
        `第 ${index + 1} 张图片格式不支持：${mimeType || '未知'}`,
      )
    }
    if (data.length === 0 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      throw new Error(`第 ${index + 1} 张图片数据不是合法 base64`)
    }
    const bytes = Buffer.from(data, 'base64').byteLength
    if (bytes > MAX_IMAGE_BYTES) {
      throw new Error(
        `第 ${index + 1} 张图片超过 ${MAX_IMAGE_BYTES} 字节`,
      )
    }
    totalBytes += bytes
    if (totalBytes > MAX_IMAGE_TOTAL_BYTES) {
      throw new Error(`图片总大小超过 ${MAX_IMAGE_TOTAL_BYTES} 字节`)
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
  modeClient?: Client,
) {
  const transcript: TimedMessage[] = []
  const pendingAsks = new Map<string, (value: string) => void>()
  const steerQueue: string[] = []
  let sessionId: string | null = null
  let runningGoal: AbortController | null = null
  let lastGoalDeniedTool: string | null = null
  let lastGoalDeniedCount = 0
  let resumed = false
  // 上下文压缩会移除旧消息，会话轮数仍按完整历史计算。
  let turns = 0
  let sessionTokens = 0
  let lastInputTokens = 0
  let lastContextWindow = 0
  let describedContextWindow = 0
  let warnedNoContextWindow = false
  let sessionMethods: readonly string[] | null = null
  let toolMethods: readonly string[] | null = null
  let toolCardSeq = 0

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

  async function toolSupports(method: string): Promise<boolean> {
    if (toolMethods === null) {
      try {
        const info = (await tools.call('describe', {})) as { methods?: unknown } | null
        toolMethods = Array.isArray(info?.methods)
          ? info.methods.filter((value): value is string => typeof value === 'string')
          : []
      } catch {
        // 旧工具实现没有 describe；按“不支持流式方法”处理
        toolMethods = []
      }
    }
    return toolMethods.includes(method)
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
        '当前会话存储不支持指定格式',
      )
    }
    return `s-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
  }

  function adoptSession(data: SessionRecords): void {
    runningGoal?.abort()
    const records = repairToolCallMessages(
      data.records,
      'Tool call was interrupted and produced no result.',
    )
    transcript.length = 0
    transcript.push(...records)
    sessionId = data.id
    turns = countTurns(records)
    resumed = records.length > 0
    const persisted = persistedUsage(records)
    sessionTokens = persisted?.sessionTokens ?? estimateMessageTokens(records)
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

  async function info(): Promise<{ id: string; resumed: boolean; messages: number; turns: number; tokens: number }> {
    return { id: await ensureSession(), resumed, turns, messages: transcript.length, tokens: sessionTokens }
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
    modelName?: string,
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
          ...(modelName !== undefined && modelName.length > 0 ? { model: modelName } : {}),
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

  async function recap(modelName?: string): Promise<string | null> {
    if (transcript.length === 0) return null
    return callModelText(
      '用一段话回顾当前会话：用户想做什么、已经完成了什么、还有什么没完成。不要编造，不超过 120 字。',
      transcript,
      undefined,
      modelName,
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
      throw new Error('只能回退到用户消息')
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
    turns = countTurns(kept)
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
    readonly turns: number
    readonly id: string | null
    readonly messages: number
    readonly tokens: number
    readonly storage: string | null
  }> {
    if (sessionId === null) {
      return { exists: false, turns: 0, id: null, messages: 0, tokens: 0, storage: null }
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
      turns,
      id: sessionId,
      messages: transcript.length,
      tokens: sessionTokens,
      storage,
    }
  }

  function setWorkspace(input: { readonly path: string }): { readonly workspace: string } {
    const target = path.resolve(input.path)
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
      throw new Error(`工作目录不存在：${target}`)
    }
    runningGoal?.abort()
    process.chdir(target)
    process.env['XATION_WORKSPACE'] = target
    return { workspace: target }
  }

  async function clear(input: { readonly storage?: string } = {}): Promise<{ readonly id: string }> {
    runningGoal?.abort()
    transcript.length = 0
    steerQueue.length = 0
    turns = 0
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

  function steer(input: { readonly text: string }): {
    readonly ok: boolean
    readonly queued: number
  } {
    const text = input.text.trim()
    if (text.length === 0) return { ok: false, queued: steerQueue.length }
    steerQueue.push(text)
    return { ok: true, queued: steerQueue.length }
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
        turns: countTurns(data.records),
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
      throw new Error('没有可恢复的会话')
    }

    const data = await loadSession(wanted)
    if (data === null) {
      throw new Error(`没有这个会话：${wanted}`)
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
    let activeMode: ModeProfile | null = null
    if (modeClient !== undefined) {
      try {
        const fetched = (await modeClient.call('current', {})) as ModeProfile | null
        if (fetched !== null && typeof fetched === 'object' && typeof fetched.tools === 'string') {
          activeMode = fetched
        }
      } catch {
        // 模式插件暂不可用时退回默认全工具 + 策略门禁行为
      }
    }
    const useMemory = activeMode?.memory ?? true
    const toolVisibility = activeMode?.tools ?? 'all'
    const memory = useMemory
      ? [loadMemory(), loadAutoMemory()].filter((part) => part.length > 0).join('\n\n')
      : ''
    const skills = toolVisibility === 'none' ? [] : enabledSkills()
    const hooks = enabledHooks()
    let userText = runningGoal ? payload.text : expandCommand(payload.text, loadCommands())
    const promptHook = await runHooksAsync(
      hooks,
      {
        event: 'UserPromptSubmit',
        prompt: userText,
        cwd: process.cwd(),
      },
      { signal: context.signal },
    )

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
    turns++

    const list =
      toolVisibility === 'none'
        ? []
        : (await tools.call('list', {})) as ToolInfo[]
    const visibleList =
      toolVisibility === 'read'
        ? list.filter((tool) => tool.kind === 'read')
        : list
    const descriptors =
      toolVisibility === 'none'
        ? []
        : [
            ...visibleList.map(({ name, description, parameters }) => ({
              name,
              description,
              parameters,
            })),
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

    const systemContext = {
      cwd: workspaceDir(),
      model: modelName,
      tools: descriptors.map(({ name, description }) => ({ name, description })),
    }
    const basePrompt =
      activeMode !== null && activeMode.systemPrompt.trim().length > 0
        ? renderSystemPrompt(activeMode.systemPrompt, systemContext)
        : buildSystemPrompt(systemContext)
    const systemText = [basePrompt, memory].filter((part) => part.length > 0).join('\n\n')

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

      const modelMessages = repairToolCallMessages(compacted.messages, copy.toolInterrupted).map(
        modelMessage,
      )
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
          const cacheFields = {
            ...(chunk.cacheReadTokens === undefined
              ? {}
              : { cacheReadTokens: chunk.cacheReadTokens }),
            ...(chunk.cacheWriteTokens === undefined
              ? {}
              : { cacheWriteTokens: chunk.cacheWriteTokens }),
          }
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
                ...cacheFields,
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
            ...cacheFields,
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
        if (useMemory) {
          appendAutoMemory(`用户：${userText.slice(0, 120)}；回答：${answer.slice(0, 120)}`)
        }

        const stopHook = await runHooksAsync(
          hooks,
          { event: 'Stop', cwd: process.cwd() },
          { signal: context.signal },
        )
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

      let completedCalls = 0
      try {
      for (const call of calls) {
        const info = list.find((tool) => tool.name === call.name)
        const isSkill = call.name === 'skill'
        const isAsk = call.name === 'ask'
        const startedAt = Date.now()
        const preHook = await runHooksAsync(
          hooks,
          {
            event: 'PreToolUse',
            tool: call.name,
            args: JSON.stringify(call.args),
            cwd: process.cwd(),
          },
          { signal: context.signal },
        )

        try {
          await events.call('publish', {
            topic: 'tool.before',
            payload: {
              name: call.name,
              kind: info?.kind ?? (isSkill || isAsk ? 'read' : 'unknown'),
              sessionId: sessionId ?? '',
              model: modelName,
            },
          })
        } catch {
          // 事件发不出去不该阻断工具执行
        }

        let output = ''
        let streamedOutput = false
        const toolCardId = `tool-live-${Date.now()}-${++toolCardSeq}`
        let askQuestion: string | undefined
        if (preHook.blocked) {
          blocked = true
          output = copy.toolHookBlocked(call.name, preHook.output)
        } else if (toolVisibility === 'none') {
          blocked = true
          output = copy.denied(`当前模式（${activeMode?.name ?? 'chat'}）不开放工具调用`)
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
        } else if (toolVisibility === 'read' && info.kind !== 'read') {
          blocked = true
          output = copy.denied(`当前模式（${activeMode?.name ?? ''}）仅允许只读工具`)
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
            if (runningGoal !== null && process.env['XATION_GOAL_UNATTENDED'] === '1') {
              const outcome = resolveUnattendedApproval(
                call.name,
                lastGoalDeniedTool,
                lastGoalDeniedCount,
              )
              lastGoalDeniedTool = call.name
              lastGoalDeniedCount = outcome.consecutiveCount
              blocked = true
              output = outcome.reason
              if (outcome.pauseGoal) {
                runningGoal.abort()
              }
            } else {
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
            } else if (choice === 'deny' || choice.trim().length === 0) {
              blocked = true
              output = copy.deniedByUser(call.name)
            } else {
              blocked = true
              output = copy.deniedWithFeedback(call.name, choice.trim())
            }
            }
          }

          if (context.signal.aborted) {
            yield interrupt()
            return
          }
          if (allowed) {
            if (await toolSupports('stream')) {
              const activeApprovalIds = new Set<string>()
              try {
                for await (const raw of tools.stream(
                  'stream',
                  {
                    name: call.name,
                    args: call.args,
                    ...(sessionId !== null && sessionId.length > 0 ? { sessionId } : {}),
                  },
                  { signal: context.signal },
                )) {
                  if (context.signal.aborted) break
                  if (raw === null || typeof raw !== 'object') continue
                  const chunk = raw as {
                    readonly type?: string
                    readonly text?: string
                    readonly output?: string
                    readonly event?: Record<string, unknown>
                    readonly request?: {
                      readonly id?: string
                      readonly tool?: string
                      readonly kind?: string
                      readonly args?: unknown
                      readonly reason?: string
                      readonly agent?: string
                    }
                  }
                  if (
                    chunk.type === 'output' &&
                    typeof chunk.text === 'string' &&
                    chunk.text.length > 0
                  ) {
                    streamedOutput = true
                    yield { type: 'tool.delta', id: toolCardId, name: call.name, text: chunk.text }
                    continue
                  }
                  if (chunk.type === 'progress' && chunk.event !== undefined) {
                    if (chunk.event['type'] === 'usage') {
                      const input =
                        typeof chunk.event['inputTokens'] === 'number' ? chunk.event['inputTokens'] : 0
                      const out =
                        typeof chunk.event['outputTokens'] === 'number' ? chunk.event['outputTokens'] : 0
                      sessionTokens += input + out
                      yield { ...chunk.event, sessionTokens }
                    } else {
                      yield chunk.event
                    }
                    continue
                  }
                  if (chunk.type === 'approval' && chunk.request !== undefined) {
                    const req = chunk.request
                    const id = typeof req.id === 'string' ? req.id : ''
                    if (id.length > 0) {
                      activeApprovalIds.add(id)
                      pendingAsks.set(id, (value) => {
                        activeApprovalIds.delete(id)
                        void tools.call('approve', { id, decision: value }).catch(() => {
                          // 工具流已结束或已取消，忽略迟到的审批回复
                        })
                      })
                      yield {
                        type: 'approval',
                        id,
                        tool: typeof req.tool === 'string' ? req.tool : call.name,
                        kind: typeof req.kind === 'string' ? req.kind : info.kind,
                        args: req.args,
                        reason:
                          typeof req.agent === 'string' && req.agent.length > 0
                            ? `[${req.agent}] ${typeof req.reason === 'string' ? req.reason : ''}`
                            : typeof req.reason === 'string'
                              ? req.reason
                              : '',
                      }
                    }
                    continue
                  }
                  if (chunk.type === 'result' && typeof chunk.output === 'string') {
                    output = chunk.output
                  }
                }
              } catch (error) {
                if (context.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
                  yield interrupt()
                  return
                }
                output = copy.toolFailed(
                  error instanceof Error ? error.message : String(error),
                )
              } finally {
                for (const id of activeApprovalIds) {
                  pendingAsks.delete(id)
                }
              }
              if (context.signal.aborted) {
                yield interrupt()
                return
              }
            } else {
              try {
                output = String(
                  await tools.call(
                    'call',
                    { name: call.name, args: call.args },
                    { signal: context.signal },
                  ),
                )
              } catch (error) {
                if (context.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
                  yield interrupt()
                  return
                }
                output = copy.toolFailed(
                  error instanceof Error ? error.message : String(error),
                )
              }
              if (context.signal.aborted) {
                yield interrupt()
                return
              }
            }
          }
        }

        if (!preHook.blocked) {
          const postHook = await runHooksAsync(
            hooks,
            {
              event: 'PostToolUse',
              tool: call.name,
              args: JSON.stringify(call.args),
              cwd: process.cwd(),
            },
            { signal: context.signal },
          )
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
          ...(streamedOutput ? { id: toolCardId } : {}),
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
        completedCalls += 1

        const rawSteps =
          call.args !== null && typeof call.args === 'object' && !Array.isArray(call.args)
            ? (call.args as Record<string, unknown>)['steps']
            : undefined
        if (!blocked && !preHook.blocked && Array.isArray(rawSteps)) {
          const validSteps = rawSteps.flatMap((entry: unknown) => {
            if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return []
            const item = entry as Record<string, unknown>
            const title = typeof item['title'] === 'string' ? item['title'].trim() : ''
            const status = item['status']
            if (
              title.length === 0 ||
              (status !== 'pending' &&
                status !== 'in_progress' &&
                status !== 'done' &&
                status !== 'skipped' &&
                status !== 'failed')
            ) {
              return []
            }
            return [{ title, status }]
          })
          if (validSteps.length > 0) {
            yield { type: 'tasks', items: validSteps }
          }
        }
      }
      if (steerQueue.length > 0) {
        const notes = steerQueue.splice(0, steerQueue.length)
        for (const note of notes) {
          const steerMessage: TimedMessage = {
            role: 'user',
            content: `[执行中纠偏] ${note}`,
            at: Date.now(),
          }
          transcript.push(steerMessage)
          await record(steerMessage)
          yield { type: 'steer', text: note }
        }
      }
      } finally {
        // 中断或异常时给未完成的工具调用补上结果，保持 tool_calls 与 tool 消息成对。
        for (let pendingIndex = completedCalls; pendingIndex < calls.length; pendingIndex += 1) {
          const pendingCall = calls[pendingIndex]
          if (pendingCall === undefined) continue
          const missing: TimedMessage = {
            role: 'tool',
            content: copy.toolInterrupted,
            toolCallId: pendingCall.id,
            toolName: pendingCall.name,
            at: Date.now(),
          }
          transcript.push(missing)
          try {
            await record(missing)
          } catch {
            // 中断占位写盘失败不覆盖原始中断或错误
          }
        }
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
      throw new Error('当前会话存储不支持格式转换')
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

  async function renameSession(input: {
    readonly sessionId?: string
    readonly title: string
  }): Promise<{ readonly id: string; readonly title: string | null }> {
    if (!(await supports('rename'))) {
      throw new Error('当前会话存储不支持重命名')
    }
    const id = input.sessionId && input.sessionId.length > 0 ? input.sessionId : await ensureSession()
    return (await session.call('rename', { sessionId: id, title: input.title })) as {
      id: string
      title: string | null
    }
  }

  async function searchSessions(input: {
    readonly query: string
  }): Promise<readonly {
    readonly id: string
    readonly storage: string
    readonly title?: string
    readonly snippet: string
    readonly matches: number
  }[]> {
    if (!(await supports('search'))) {
      throw new Error('当前会话存储不支持正文搜索')
    }
    return (await session.call('search', { query: input.query })) as readonly {
      id: string
      storage: string
      title?: string
      snippet: string
      matches: number
    }[]
  }

  async function sessionTree(input: { readonly sessionId?: string } = {}): Promise<{
    readonly id: string
    readonly activeLeaf: string | null
    readonly nodes: readonly {
      readonly id: string
      readonly parentId: string | null
      readonly record: { readonly role: string; readonly content: string; readonly at: number }
    }[]
  } | null> {
    if (!(await supports('tree'))) {
      throw new Error('当前会话存储不支持树形分支导航')
    }
    const id = input.sessionId && input.sessionId.length > 0 ? input.sessionId : await ensureSession()
    return (await session.call('tree', { sessionId: id })) as {
      id: string
      activeLeaf: string | null
      nodes: readonly {
        id: string
        parentId: string | null
        record: { role: string; content: string; at: number }
      }[]
    } | null
  }

  async function checkoutSession(input: {
    readonly sessionId?: string
    readonly nodeId: string
  }): Promise<{ readonly activeLeaf: string; readonly records: number }> {
    if (!(await supports('checkout'))) {
      throw new Error('当前会话存储不支持树形分支切换')
    }
    const id = input.sessionId && input.sessionId.length > 0 ? input.sessionId : await ensureSession()
    return (await session.call('checkout', { sessionId: id, nodeId: input.nodeId })) as {
      activeLeaf: string
      records: number
    }
  }

  function skills(): Array<{
    readonly name: string
    readonly description: string
    readonly body: string
    readonly enabled: boolean
  }> {
    const state = loadExtensionState()
    return loadSkills().map(({ name, description, body }) => ({
      name,
      description,
      body,
      enabled: state.skills[name] !== false,
    }))
  }

  function hooks(): {
    readonly config: Record<string, readonly { readonly matcher?: string; readonly command: string }[]>
    readonly warnings: readonly string[]
    readonly entries: Array<{
      readonly id: string
      readonly event: string
      readonly matcher?: string
      readonly command: string
      readonly enabled: boolean
    }>
  } {
    const loaded = loadHooks()
    const state = loadExtensionState()
    return {
      config: loaded.config,
      warnings: loaded.warnings,
      entries: hookEntries(loaded).map((entry) => ({
        ...entry,
        enabled: state.hooks[entry.id] !== false,
      })),
    }
  }

  function setSkillEnabled(input: { readonly name?: unknown; readonly enabled?: unknown }): {
    readonly updated: boolean
    readonly name: string
    readonly enabled: boolean
  } {
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    const enabled = input.enabled === true
    if (name.length === 0) return { updated: false, name, enabled }
    const state = loadExtensionState()
    saveExtensionState(setExtensionEnabled(state, 'skills', name, enabled), extensionStateFile())
    return { updated: true, name, enabled }
  }

  function setHookEnabled(input: { readonly id?: unknown; readonly enabled?: unknown }): {
    readonly updated: boolean
    readonly id: string
    readonly enabled: boolean
  } {
    const id = typeof input.id === 'string' ? input.id.trim() : ''
    const enabled = input.enabled === true
    if (id.length === 0) return { updated: false, id, enabled }
    const state = loadExtensionState()
    saveExtensionState(setExtensionEnabled(state, 'hooks', id, enabled), extensionStateFile())
    return { updated: true, id, enabled }
  }

  return {
    turn,
    info,
    sessions,
    resume,
    answer,
    steer,
    clear,
    compact,
    history,
    recap,
    rewind,
    sessionBackends,
    convertSession,
    renameSession,
    searchSessions,
    sessionTree,
    checkoutSession,
    sessionStorage,
    sessionExists,
    sessionStatus,
    setWorkspace,
    skills,
    hooks,
    setSkillEnabled,
    setHookEnabled,
  }
}
