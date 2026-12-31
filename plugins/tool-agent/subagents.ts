import type { Client } from '../../sdk/src/index.ts'
import type {
  ChatMessage,
  ModelChunk,
  ToolCall,
} from './contracts/chat-model/types.ts'
import type {
  ToolApprovalRequest,
  ToolChunk,
  ToolDescriptor,
  ToolStreamOptions,
} from './contracts/tool/types.ts'
import { subagentCopy } from './copy.ts'
import type { SubagentCopy, SubagentLanguage } from './copy.ts'
import { loadExtensionState } from './extension-state.ts'
import { loadAgents, loadSkills, skillToolDescription } from './extensions.ts'
import type { AgentDefinition, Skill } from './extensions.ts'
import { filterHooks, loadHooks, runHooksAsync } from './hooks.ts'
import type { LoadedHooks } from './hooks.ts'
import type { ToolSources } from './sources.ts'

const MAX_AGENT_RECORDS = 50
const MAX_CONSECUTIVE_TOOL_ERRORS = 3

function createAsyncQueue<T>() {
  const values: T[] = []
  const waiters: Array<{
    resolve: (result: IteratorResult<T>) => void
    reject: (error: unknown) => void
  }> = []
  let ended = false
  let failure: { error: unknown } | null = null

  return {
    push(value: T): void {
      if (ended || failure !== null) return
      const waiter = waiters.shift()
      if (waiter !== undefined) {
        waiter.resolve({ value, done: false })
        return
      }
      values.push(value)
    },
    fail(error: unknown): void {
      if (ended || failure !== null) return
      failure = { error }
      while (waiters.length > 0) waiters.shift()?.reject(error)
    },
    close(): void {
      if (ended || failure !== null) return
      ended = true
      while (waiters.length > 0) waiters.shift()?.resolve({ value: undefined, done: true })
    },
    next(): Promise<IteratorResult<T>> {
      const item = values.shift()
      if (item !== undefined) return Promise.resolve({ value: item, done: false })
      if (failure !== null) {
        const err = failure.error
        failure = null
        ended = true
        return Promise.reject(err)
      }
      if (ended) return Promise.resolve({ value: undefined, done: true })
      return new Promise<IteratorResult<T>>((resolve, reject) => {
        waiters.push({ resolve, reject })
      })
    },
  }
}

interface Verdict {
  readonly decision: 'allow' | 'deny' | 'ask'
  readonly reason: string
}

class SubagentTaskError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SubagentTaskError'
  }
}

export interface AgentRecordView {
  readonly id: string
  readonly name: string
  readonly task: string
  readonly status: 'running' | 'done' | 'failed' | 'cancelled'
  readonly startedAt: number
  readonly steps: number
}

interface AgentRecord {
  readonly id: string
  readonly name: string
  readonly task: string
  readonly startedAt: number
  status: 'running' | 'done' | 'failed' | 'cancelled'
  steps: number
  readonly controller: AbortController
}

export interface SubagentDeps {
  readonly model: Client
  readonly sources: ToolSources
  readonly policy: Client
  readonly events?: Client
  readonly session?: Client
  readonly workspace: () => string
  readonly language?: () => SubagentLanguage
  readonly onEvent?: (event: unknown) => void
  readonly agents?: () => AgentDefinition[]
  readonly skills?: () => readonly Skill[]
  readonly hooks?: () => LoadedHooks
}

export interface Subagents {
  descriptor(): ToolDescriptor
  run(rawArgs: unknown, signal?: AbortSignal): Promise<string>
  stream(rawArgs: unknown, options?: ToolStreamOptions): AsyncIterable<ToolChunk>
  approve(input: { readonly id: string; readonly decision: string }): { readonly ok: boolean }
  agents(): AgentRecordView[]
  cancel(input: { readonly id?: string }): { readonly cancelled: number }
}

export interface AgentTools {
  list(): readonly ToolDescriptor[]
  call(
    call: {
      readonly name: string
      readonly args: Record<string, unknown>
    },
    options?: ToolStreamOptions,
  ): Promise<string>
  stream(
    call: {
      readonly name: string
      readonly args: Record<string, unknown>
    },
    options?: ToolStreamOptions,
  ): AsyncIterable<ToolChunk>
}

function enabledSkills(): Skill[] {
  const state = loadExtensionState()
  return loadSkills().filter((skill) => state.skills[skill.name] !== false)
}

function enabledHooks(): LoadedHooks {
  const state = loadExtensionState()
  const disabled = new Set(
    Object.entries(state.hooks)
      .filter(([, enabled]) => enabled === false)
      .map(([id]) => id),
  )
  return filterHooks(loadHooks(), disabled)
}

function agentRoles(definitions: readonly AgentDefinition[]): string {
  return definitions
    .map((agent) => {
      const model = agent.model === undefined ? '' : `，模型 ${agent.model}`
      return `${agent.name}（${agent.description}${model}）`
    })
    .join('；')
}

function agentDescriptor(definitions: readonly AgentDefinition[]): ToolDescriptor {
  return {
    name: 'agent',
    kind: 'read',
    description: `启动能使用工作区工具的隔离子代理；可用角色：${agentRoles(definitions)}。传 tasks 可并行执行多个任务，可用 model 覆盖模型（支持 提供商/模型 跨档案路由）`,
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
        model: {
          type: 'string',
          description: '子代理使用的模型名或 提供商/模型；省略时用角色定义的模型，再省略则跟随当前模型',
        },
      },
    },
  }
}

function allowedTool(definition: AgentDefinition, name: string): boolean {
  return (
    definition.tools === undefined ||
    definition.tools.includes('*') ||
    definition.tools.includes(name)
  )
}

function agentDescriptors(
  definition: AgentDefinition,
  sources: readonly ToolDescriptor[],
  skills: readonly Skill[],
): readonly ToolDescriptor[] {
  const descriptors = sources
    .filter((source) => allowedTool(definition, source.name))
    .map(({ name, kind, description, parameters }) => ({
      name,
      kind,
      description,
      parameters,
    }))
  if (skills.length > 0 && allowedTool(definition, 'skill')) {
    descriptors.push({
      name: 'skill',
      kind: 'read',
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

export function createSubagents(deps: SubagentDeps): Subagents {
  const records = new Map<string, AgentRecord>()
  const pendingApprovals = new Map<string, (decision: string) => void>()
  let approvalChain: Promise<void> = Promise.resolve()
  let counter = 0

  function copyFor(): SubagentCopy {
    return subagentCopy(deps.language?.() ?? 'en')
  }

  function requestSerializedApproval(
    request: ToolApprovalRequest,
    emitApproval: (req: ToolApprovalRequest) => void,
    signal: AbortSignal,
  ): Promise<string> {
    return new Promise<string>((resolve) => {
      const execute = async (): Promise<void> => {
        if (signal.aborted) {
          resolve('deny')
          return
        }
        await new Promise<void>((done) => {
          let settled = false
          const finish = (decision: string): void => {
            if (settled) return
            settled = true
            pendingApprovals.delete(request.id)
            signal.removeEventListener('abort', onAbort)
            resolve(decision)
            done()
          }
          const onAbort = (): void => finish('deny')
          pendingApprovals.set(request.id, finish)
          signal.addEventListener('abort', onAbort, { once: true })
          emitApproval(request)
        })
      }
      approvalChain = approvalChain.then(execute, execute).catch(() => {
        // 单个审批中断不应阻塞后续排队的子代理审批
      })
    })
  }

  function approve(input: { readonly id: string; readonly decision: string }): { readonly ok: boolean } {
    const resolve = pendingApprovals.get(input.id)
    if (resolve === undefined) return { ok: false }
    resolve(input.decision)
    return { ok: true }
  }

  function prune(): void {
    if (records.size <= MAX_AGENT_RECORDS) return
    const finished = [...records.values()]
      .filter((record) => record.status !== 'running')
      .sort((left, right) => left.startedAt - right.startedAt)
    for (const record of finished.slice(0, records.size - MAX_AGENT_RECORDS)) {
      records.delete(record.id)
    }
  }

  function createRecord(
    name: string,
    task: string,
    controller: AbortController,
  ): AgentRecord {
    counter += 1
    const record: AgentRecord = {
      id: `agent-${counter}`,
      name,
      task: task.replace(/\s+/g, ' ').slice(0, 180),
      startedAt: Date.now(),
      status: 'running',
      steps: 0,
      controller,
    }
    records.set(record.id, record)
    prune()
    return record
  }

  function agentList(): AgentRecordView[] {
    return [...records.values()]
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

  function cancelRecord(input: { readonly id?: string }, copy: SubagentCopy): {
    readonly cancelled: number
  } {
    const wanted = input.id?.trim() ?? ''
    if (wanted.length === 0 || wanted === 'all') {
      let cancelled = 0
      for (const record of records.values()) {
        if (record.status !== 'running') continue
        record.status = 'cancelled'
        record.controller.abort()
        cancelled += 1
      }
      return { cancelled }
    }

    const record = records.get(wanted)
    if (record === undefined) {
      throw new SubagentTaskError(copy.agentUnknownTask(wanted))
    }
    if (record.status !== 'running') return { cancelled: 0 }
    record.status = 'cancelled'
    record.controller.abort()
    return { cancelled: 1 }
  }

  async function currentSessionId(): Promise<string> {
    if (deps.session === undefined) return ''
    try {
      const ref = (await deps.session.call('latest', {})) as { id?: unknown } | null
      return typeof ref?.id === 'string' ? ref.id : ''
    } catch {
      // 会话索引不可用时用量事件仍可发出，只是不带会话编号
      return ''
    }
  }

  async function describedModel(copy: SubagentCopy): Promise<string> {
    try {
      const info = (await deps.model.call('describe', {})) as { model?: unknown } | null
      if (typeof info?.model === 'string' && info.model.length > 0) return info.model
    } catch {
      // 模型插件不支持 describe 时用通用名称
    }
    return copy.defaultModel
  }

  async function runAgentTask(
    definition: AgentDefinition,
    task: string,
    parentSignal: AbortSignal,
    options: {
      readonly sources: readonly ToolDescriptor[]
      readonly skills: readonly Skill[]
      readonly hooks: LoadedHooks
      readonly copy: SubagentCopy
      readonly modelOverride?: string
      readonly sessionId?: string
      readonly emit: (event: unknown) => void
      readonly requestApproval?: (
        request: ToolApprovalRequest,
        signal: AbortSignal,
      ) => Promise<string>
    },
  ): Promise<string> {
    const controller = new AbortController()
    const onParentAbort = (): void => controller.abort()
    if (parentSignal.aborted) controller.abort()
    parentSignal.addEventListener('abort', onParentAbort, { once: true })

    const record = createRecord(definition.name, task, controller)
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
    const usedModel = options.modelOverride ?? (await describedModel(options.copy))
    const sessionId =
      options.sessionId !== undefined && options.sessionId.length > 0
        ? options.sessionId
        : await currentSessionId()
    const policyScope = `${sessionId}\u0000${deps.workspace()}`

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
    let lastErrorSignature = ''
    let consecutiveErrors = 0

    try {
      while (true) {
        if (controller.signal.aborted) break
        if (definition.maxSteps !== undefined && step >= definition.maxSteps) {
          answer = options.copy.agentMaxSteps(definition.name, definition.maxSteps)
          break
        }
        step += 1
        record.steps = step
        let stepAnswer = ''
        const calls: ToolCall[] = []
        const request = {
          messages,
          tools: descriptors,
          ...(options.modelOverride === undefined ? {} : { model: options.modelOverride }),
        }
        const stream = deps.model.stream('stream', request, {
          signal: controller.signal,
        }) as AsyncIterable<ModelChunk>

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
            if (deps.events !== undefined) {
              try {
                await deps.events.call('publish', {
                  topic: 'usage',
                  payload: {
                    at: Date.now(),
                    sessionId,
                    model: usedModel,
                    inputTokens: chunk.inputTokens,
                    outputTokens: chunk.outputTokens,
                    contextWindow: chunk.contextWindow,
                  },
                })
              } catch {
                // 子代理用量事件发不出去不阻断主任务。
              }
            }
            options.emit({
              type: 'usage',
              inputTokens: chunk.inputTokens,
              outputTokens: chunk.outputTokens,
              contextWindow: chunk.contextWindow,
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

        let stepCalls = 0
        let stepFailures = 0
        const stepSignatures: string[] = []

        for (const call of calls) {
          if (controller.signal.aborted) break
          stepCalls += 1
          let failed = false
          let output = ''
          const callArgs =
            call.args !== null &&
            typeof call.args === 'object' &&
            !Array.isArray(call.args)
              ? (call.args as Record<string, unknown>)
              : {}
          const allowed = allowedTool(definition, call.name)
          const preHook = await runHooksAsync(
            options.hooks,
            {
              event: 'PreToolUse',
              tool: call.name,
              args: JSON.stringify(callArgs),
              cwd: deps.workspace(),
            },
            { signal: parentSignal },
          )

          if (preHook.blocked) {
            failed = true
            output = options.copy.toolHookBlocked(call.name, preHook.output)
          } else if (call.name === 'skill') {
            const skillName = String(callArgs['name'] ?? '')
            const skill = options.skills.find((entry) => entry.name === skillName)
            if (skill === undefined) {
              failed = true
              output = options.copy.skillMissing(
                skillName,
                options.skills.map((entry) => entry.name).join(', '),
              )
            } else {
              output = skill.body
            }
          } else {
            const info = options.sources.find((entry) => entry.name === call.name)
            if (info === undefined) {
              failed = true
              output = options.copy.unknownTool(call.name)
            } else if (!allowed) {
              failed = true
              output = options.copy.agentToolNotAllowed(definition.name, call.name)
            } else {
              const verdict = (await deps.policy.call('decide', {
                tool: { name: call.name, kind: info.kind },
                args: callArgs,
                context: `子代理 ${definition.name} 的任务：${task.slice(0, 1200)}`,
                scope: policyScope,
              })) as Verdict

              let permitted = verdict.decision === 'allow'
              if (verdict.decision === 'deny') {
                failed = true
                output = options.copy.denied(verdict.reason)
              } else if (verdict.decision === 'ask') {
                if (options.requestApproval !== undefined) {
                  const approvalId = `sub-approval-${Date.now()}-${++counter}-${Math.random().toString(16).slice(2, 6)}`
                  const decision = await options.requestApproval(
                    {
                      id: approvalId,
                      tool: call.name,
                      kind: info.kind,
                      args: callArgs,
                      reason: verdict.reason,
                      agent: definition.name,
                    },
                    controller.signal,
                  )
                  if (controller.signal.aborted) break
                  if (decision === 'allow' || decision === 'allow-session') {
                    if (decision === 'allow-session') {
                      try {
                        await deps.policy.call('allowForSession', {
                          name: call.name,
                          kind: info.kind,
                          args: callArgs,
                          scope: policyScope,
                        })
                      } catch {
                        // 本会话授权写入失败时仅放行本次调用，避免阻断用户已同意的操作
                      }
                    }
                    permitted = true
                  } else {
                    failed = true
                    output = options.copy.agentApprovalDenied(definition.name, call.name)
                  }
                } else {
                  failed = true
                  output = options.copy.approvalUnavailable(
                    definition.name,
                    call.name,
                    verdict.reason,
                  )
                }
              }

              if (controller.signal.aborted) break
              if (permitted) {
                try {
                  output = String(
                    await deps.sources.call(call.name, callArgs, controller.signal),
                  )
                } catch (error) {
                  failed = true
                  output = options.copy.toolFailed(
                    error instanceof Error ? error.message : String(error),
                  )
                }
              }
            }
          }

          if (failed) {
            stepFailures += 1
            stepSignatures.push(`${call.name}:${output.slice(0, 160)}`)
          }

          if (!preHook.blocked) {
            const postHook = await runHooksAsync(
              options.hooks,
              {
                event: 'PostToolUse',
                tool: call.name,
                args: JSON.stringify(callArgs),
                cwd: deps.workspace(),
              },
              { signal: parentSignal },
            )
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

        if (controller.signal.aborted) break
        if (stepCalls > 0 && stepFailures === stepCalls) {
          const signature = stepSignatures.join('|')
          if (signature === lastErrorSignature) {
            consecutiveErrors += 1
          } else {
            lastErrorSignature = signature
            consecutiveErrors = 1
          }
          if (consecutiveErrors >= MAX_CONSECUTIVE_TOOL_ERRORS) {
            status = 'failed'
            answer = options.copy.agentCircuitBroken(
              definition.name,
              MAX_CONSECUTIVE_TOOL_ERRORS,
              lastErrorSignature,
            )
            break
          }
        } else if (stepCalls > 0) {
          consecutiveErrors = 0
          lastErrorSignature = ''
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

  function parseInvocation(rawArgs: unknown, copy: SubagentCopy):
    | { readonly ok: false; readonly message: string }
    | {
        readonly ok: true
        readonly definition: AgentDefinition
        readonly tasks: readonly string[]
        readonly modelOverride?: string
      } {
    const args =
      rawArgs !== null && typeof rawArgs === 'object'
        ? (rawArgs as { task?: unknown; tasks?: unknown; name?: unknown; model?: unknown })
        : {}
    const requestedName =
      typeof args.name === 'string' && args.name.trim().length > 0
        ? args.name.trim()
        : 'general'
    const definitions = deps.agents?.() ?? loadAgents()
    const definition = definitions.find((entry) => entry.name === requestedName)
    if (definition === undefined) {
      return {
        ok: false,
        message: copy.agentUnknown(
          requestedName,
          definitions.map((entry) => entry.name).join(', '),
        ),
      }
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
    if (tasks.length === 0) return { ok: false, message: copy.subagentMissingTask }

    const requestedModel =
      typeof args.model === 'string' && args.model.trim().length > 0
        ? args.model.trim()
        : undefined
    const modelOverride = requestedModel ?? definition.model
    return {
      ok: true,
      definition,
      tasks,
      ...(modelOverride === undefined ? {} : { modelOverride }),
    }
  }

  async function run(rawArgs: unknown, parentSignal?: AbortSignal): Promise<string> {
    const copy = copyFor()
    const signal = parentSignal ?? new AbortController().signal
    const parsed = parseInvocation(rawArgs, copy)
    if (!parsed.ok) return parsed.message

    const sources = await deps.sources.list()
    const skills = deps.skills?.() ?? enabledSkills()
    const hooks = deps.hooks?.() ?? enabledHooks()

    const outputs = await Promise.all(
      parsed.tasks.map((task) =>
        runAgentTask(parsed.definition, task, signal, {
          sources,
          skills,
          hooks,
          copy,
          ...(parsed.modelOverride === undefined ? {} : { modelOverride: parsed.modelOverride }),
          emit: (event) => deps.onEvent?.(event),
        }),
      ),
    )

    const combined = outputs.filter((output) => output.trim().length > 0).join('\n\n---\n\n')
    return combined.length > 0 ? combined : copy.subagentNoAnswer
  }

  async function* stream(
    rawArgs: unknown,
    streamOptions?: ToolStreamOptions,
  ): AsyncIterable<ToolChunk> {
    if (streamOptions?.signal?.aborted) {
      throw new DOMException('已取消', 'AbortError')
    }
    const copy = copyFor()
    const parsed = parseInvocation(rawArgs, copy)
    if (!parsed.ok) {
      yield { type: 'result', output: parsed.message }
      return
    }

    const sources = await deps.sources.list()
    const skills = deps.skills?.() ?? enabledSkills()
    const hooks = deps.hooks?.() ?? enabledHooks()
    const streamController = new AbortController()
    const onParentAbort = (): void => streamController.abort()
    streamOptions?.signal?.addEventListener('abort', onParentAbort, { once: true })
    const queue = createAsyncQueue<ToolChunk>()

    const work = Promise.all(
      parsed.tasks.map((task) =>
        runAgentTask(parsed.definition, task, streamController.signal, {
          sources,
          skills,
          hooks,
          copy,
          ...(parsed.modelOverride === undefined ? {} : { modelOverride: parsed.modelOverride }),
          ...(streamOptions?.sessionId === undefined ? {} : { sessionId: streamOptions.sessionId }),
          emit: (event) => {
            if (event !== null && typeof event === 'object' && !Array.isArray(event)) {
              queue.push({ type: 'progress', event: event as Readonly<Record<string, unknown>> })
            }
            deps.onEvent?.(event)
          },
          requestApproval: (request, signal) =>
            requestSerializedApproval(
              request,
              (emitted) => queue.push({ type: 'approval', request: emitted }),
              signal,
            ),
        }),
      ),
    )
      .then((outputs) => {
        const combined = outputs.filter((output) => output.trim().length > 0).join('\n\n---\n\n')
        queue.push({
          type: 'result',
          output: combined.length > 0 ? combined : copy.subagentNoAnswer,
        })
        queue.close()
      })
      .catch((error: unknown) => {
        queue.fail(error)
      })

    try {
      for (;;) {
        const step = await queue.next()
        if (step.done) break
        yield step.value
      }
      await work
    } finally {
      streamOptions?.signal?.removeEventListener('abort', onParentAbort)
      streamController.abort()
    }
  }

  return {
    descriptor: () => agentDescriptor(deps.agents?.() ?? loadAgents()),
    run,
    stream,
    approve,
    agents: agentList,
    cancel: (input) => cancelRecord(input, copyFor()),
  }
}

export function createAgentTools(service: Subagents): AgentTools {
  return {
    list: () => [service.descriptor()],
    call: async (call, options) => {
      if (call.name !== 'agent') {
        throw new Error(`没有这个工具：${call.name}`)
      }
      return service.run(call.args, options?.signal)
    },
    async *stream(call, options) {
      if (call.name !== 'agent') {
        throw new Error(`没有这个工具：${call.name}`)
      }
      yield* service.stream(call.args, options)
    },
  }
}
