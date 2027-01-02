import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import type { EffortLevel, ImageAttachment } from './contracts/chat-model/types.ts'
import type { ModeListResult, ModeSummary } from './contracts/mode/types.ts'
import type { SessionUsage, SessionWorked } from './contracts/session/types.ts'
import { commandsFor, stripAnsi } from '../../tui/src/index.ts'
import type { TuiLanguage, ViewCompaction, ViewModal } from '../../tui/src/index.ts'
import type { ApprovalRequest } from './approval.ts'
import { copyToClipboard as copyText } from './clipboard.ts'
import type { AutocompactSettings } from './context-report.ts'
import { terminalCopy } from './copy.ts'
import type { TerminalCopy } from './copy.ts'
import { extractCopySegments, parseCopyArgs } from './copy-segments.ts'
import type { CopySegment } from './copy-segments.ts'
import { costOf, formatUsd } from './cost.ts'
import type { Prices } from './cost.ts'
import { messageOf } from './message.ts'
import { EMPTY_MODEL_PROFILE } from './model-view.ts'
import type { ModelRegistryState } from './model-view.ts'
import { saveRecap } from './recap.ts'
import { WORKFLOW_COMMAND } from './workflow-command.ts'
import { workflowCopy } from './workflow-copy.ts'
import { WorkflowSession } from './workflow-session.ts'

export type Ask = (reason: string, modal: ViewModal) => Promise<boolean>
export type DangerConfirm = (
  title: string,
  lines: readonly string[],
  action: string,
) => Promise<boolean>

export interface Verdict {
  readonly decision: 'allow' | 'deny' | 'ask'
  readonly reason: string
}

export interface SetupField {
  readonly key: string
  readonly label: string
  readonly secret?: boolean
}

export interface Preset {
  readonly id: string
  readonly label: string
  readonly baseUrl: string
  readonly model: string
  readonly protocol?: string
}

export interface SessionSummary {
  readonly id: string
  readonly turns?: number
  readonly at: number
  readonly preview: string
  readonly storage?: string
}

export interface SessionRecord {
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  readonly content: string
  readonly toolCalls?: unknown
  readonly toolCallId?: string
  readonly toolName?: string
  readonly at?: number
  readonly usage?: SessionUsage
  readonly worked?: SessionWorked
}

export interface SessionRecords {
  readonly id: string
  readonly records: readonly SessionRecord[]
}

export interface PluginStatus {
  readonly name: string
  readonly version: string
  readonly state: string
  readonly requires?: Record<string, string>
  readonly optionalRequires?: Record<string, string>
  readonly reason?: string
}

export interface DependentInfo {
  readonly plugin: string
  readonly optional: boolean
}

export interface UsageEvent {
  readonly type: 'usage'
  readonly inputTokens: number
  readonly outputTokens: number
  readonly contextWindow: number
  readonly sessionTokens: number
}

export interface AgentStreamEvent {
  readonly phase: 'start' | 'delta' | 'tool' | 'end'
  readonly id: string
  readonly name: string
  readonly task?: string
  readonly text?: string
  readonly tool?: string
  readonly output?: string
  readonly status?: 'running' | 'done' | 'failed' | 'cancelled'
}

export interface Clients {
  readonly loop: Client
  readonly tools: Client
  readonly policy: Client
  readonly mode?: Client | undefined
  readonly host: Client
  readonly setup?: Client | undefined
  readonly settings: Client
  readonly model: Client
  readonly market?: Client | undefined
  readonly modelProfiles?: Client | undefined
  readonly workspace?: Client | undefined
  readonly commands?: Client | undefined
  readonly usageCalendar: Client | undefined
  readonly update?: Client | undefined
  readonly jobs?: Client | undefined
  readonly ui: Client | undefined
  readonly decide: (name: string, kind: string) => Promise<Verdict>
  readonly generateRecapText: (language: TuiLanguage) => Promise<string | null>
  readonly close: () => void
  readonly available: (plugin: string) => Promise<boolean>
}

export interface CommandHubResponse {
  readonly handled: boolean
  readonly output: string
  readonly workspace?: string
  readonly mode?: string
  readonly planModeActive?: boolean
  readonly clearedSession?: boolean
  readonly marketBlocked?: {
    readonly name: string
    readonly dependents: readonly unknown[]
  }
}

export interface SharedState {
  readonly clients: Clients
  readonly workflow: WorkflowSession
  mode: string
  modes: string[]
  modeSummaries: ModeSummary[]
  previousModeBeforeWorkflow: string
  effort: EffortLevel | null
  effortLevels: EffortLevel[]
  lastAnswer: string
  sessionInput: number
  sessionOutput: number
  modelName: string
  modelState: ModelRegistryState
  modelStateLoaded: boolean
  storagePluginCount: number
  needsSetupHint: boolean
  prices: Prices
  planModeActive: boolean
  startPlugins: string[]
  initialSettings?: Record<string, string>
}

export const EMPTY_MODEL_STATE: ModelRegistryState = {
  providers: [],
  profiles: [],
  groups: [],
  active: EMPTY_MODEL_PROFILE,
  base: EMPTY_MODEL_PROFILE,
  sessionOverride: null,
  pinned: false,
  effort: null,
  effortLevels: ['auto', 'low', 'medium', 'high'],
  availableProtocols: [],
}

export function currentWorkspacePath(): string {
  return process.env['XATION_WORKSPACE'] ?? process.cwd()
}

export function syncWorkspaceLocal(directory: string): void {
  try {
    process.chdir(directory)
  } catch {
    // 若子目录不可切换，仍同步环境变量以便后续工具调用传正确路径
  }
  process.env['XATION_WORKSPACE'] = directory
}

export function applyModeList(shared: SharedState, result: ModeListResult | null): void {
  if (result === null || !Array.isArray(result.modes)) return
  shared.modeSummaries = [...result.modes]
  const names = shared.modeSummaries.map((entry) => entry.name)
  if (names.length > 0) shared.modes = names
}

export function applyModelState(
  shared: SharedState,
  next: ModelRegistryState,
  loaded = true,
): void {
  shared.modelState = next
  shared.modelStateLoaded = loaded
  shared.modelName = next.active.model
  shared.effortLevels = [...next.effortLevels]
  if (shared.effort !== null && !shared.effortLevels.includes(shared.effort)) {
    shared.effort = null
  }
}

export async function refreshModelState(shared: SharedState): Promise<ModelRegistryState> {
  if (shared.clients.modelProfiles === undefined) return shared.modelState
  const next = (await shared.clients.modelProfiles.call('state', {})) as ModelRegistryState
  applyModelState(shared, next, true)
  return next
}

export async function ensureModelState(shared: SharedState): Promise<ModelRegistryState> {
  if (shared.modelStateLoaded) return shared.modelState
  return refreshModelState(shared)
}

export async function refreshEffortLevels(shared: SharedState): Promise<void> {
  if (shared.clients.modelProfiles !== undefined) {
    try {
      const info = (await shared.clients.modelProfiles.call('refreshEfforts', {})) as {
        effortLevels?: EffortLevel[]
      } | null
      if (info !== null && Array.isArray(info.effortLevels)) {
        shared.effortLevels = [...info.effortLevels]
      }
    } catch {
      // 模型档案服务暂不可用时保留当前推理档位列表
    }
  }
  if (shared.effort !== null && !shared.effortLevels.includes(shared.effort)) {
    shared.effort = null
  }
}

export async function refreshModes(shared: SharedState): Promise<void> {
  if (shared.clients.mode === undefined) return
  try {
    const listed = (await shared.clients.mode.call('list', {})) as ModeListResult
    applyModeList(shared, listed)
  } catch {
    // 模式列表刷新失败时保留原有缓存
  }
}

export function storageLabel(storage: string, copy: TerminalCopy): string {
  if (storage === 'jsonl') return copy.storage.jsonl
  if (storage === 'tree') return copy.storage.tree
  if (storage === 'memory') return copy.storage.memory
  return storage.length > 0 ? storage : copy.storage.unknown
}

export function mcpSource(
  sources: unknown,
): { readonly name?: unknown; readonly info?: unknown } | undefined {
  if (!Array.isArray(sources)) return undefined
  return sources.find((item) => {
    if (item === null || typeof item !== 'object') return false
    const info = (item as { info?: unknown }).info
    if (info === null || typeof info !== 'object') return false
    return (info as { sourceKind?: unknown }).sourceKind === 'mcp'
  }) as { readonly name?: unknown; readonly info?: unknown } | undefined
}

export function needsConfig(error: string): boolean {
  return /未配置模型|not configured|XATION_BASE_URL|XATION_API_KEY|XATION_MODEL/i.test(error)
}

export async function pluginStatus(clients: Clients): Promise<PluginStatus[]> {
  return (await clients.host.call('status', {})) as PluginStatus[]
}

export function compactLine(plugin: PluginStatus): string {
  const mark = plugin.state === 'active' ? '✓' : plugin.state === 'standby' ? '○' : plugin.state
  return `${plugin.name} ${mark}`
}

export async function pluginLines(clients: Clients): Promise<string[]> {
  return (await pluginStatus(clients)).map(compactLine)
}

export async function pluginDetails(clients: Clients, copy: TerminalCopy): Promise<string[]> {
  return (await pluginStatus(clients)).map((plugin) => {
    const requires = Object.entries(plugin.requires ?? {})
      .map(([name, range]) => `${name}@${range}`)
      .join(', ')

    const state =
      plugin.state === 'active'
        ? '✓'
        : plugin.state === 'standby'
          ? `○ ${copy.pluginDetails.standby}`
          : plugin.state
    const parts = [`${plugin.name}@${plugin.version} ${state}`]
    if (requires.length > 0) parts.push(`${copy.pluginDetails.requires}: ${requires}`)
    if ((plugin.reason ?? '').length > 0) {
      parts.push(`${copy.pluginDetails.reason}: ${plugin.reason}`)
    }
    return parts.join('  ')
  })
}

export async function setupFields(clients: Clients, language: TuiLanguage): Promise<SetupField[]> {
  if (clients.setup === undefined) return []
  const fields = (await clients.setup.call('fields', { language })) as Array<{
    key: string
    label: string
    secret?: boolean
  }>
  return fields.map((field) => ({
    key: field.key,
    label: field.label,
    secret: field.secret === true,
  }))
}

export async function runTool(
  clients: Clients,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  return String(await clients.tools.call('call', { name, args }))
}

export async function readPrevious(clients: Clients, target: string): Promise<string | null> {
  try {
    return await runTool(clients, 'read', { path: target })
  } catch {
    return null
  }
}

export function previewDiff(previous: string | null, next: string, copy: TerminalCopy): string[] {
  const oldLines = previous === null ? [] : previous.split('\n')
  const nextLines = next.split('\n')
  const lines: string[] = []
  lines.push(previous === null ? copy.diff.newFile : copy.diff.oldLines(oldLines.length))
  lines.push(copy.diff.newLines(nextLines.length))
  for (const line of nextLines.slice(0, 8)) lines.push(`+ ${line}`)
  if (nextLines.length > 8) lines.push(copy.diff.moreLines(nextLines.length - 8))
  return lines
}

function normalizeDependents(raw: readonly unknown[]): DependentInfo[] {
  return raw.flatMap((entry) => {
    if (entry === null || typeof entry !== 'object') return []
    const record = entry as { plugin?: unknown; optional?: unknown }
    if (typeof record.plugin !== 'string') return []
    return [
      {
        plugin: record.plugin,
        optional: record.optional === true,
      },
    ]
  })
}

export function copySegmentKindLabel(segment: CopySegment, text: TerminalCopy): string {
  if (segment.kind === 'answer') return text.command.copyKindAnswer
  if (segment.kind === 'quote') return text.command.copyKindQuote
  return segment.language === undefined || segment.language.length === 0
    ? text.command.copyKindCode
    : `${text.command.copyKindCode} [${segment.language}]`
}

export function copySegmentSummary(segment: CopySegment, text: TerminalCopy): string {
  return `${segment.index}. ${copySegmentKindLabel(segment, text)} (${segment.text.length})`
}

export async function turn(
  clients: Clients,
  text: string,
  effort: EffortLevel | null,
  onText: (chunk: string) => void,
  onThinking: (chunk: string) => void,
  onUsage: (usage: UsageEvent) => void,
  onTool: (name: string, output: string, question?: string, id?: string) => void,
  onAgent: (event: AgentStreamEvent) => void,
  onAsk: (ask: {
    readonly id: string
    readonly question: string
    readonly options: readonly string[]
    readonly allowInput: boolean
  }) => void,
  onApproval: (approval: ApprovalRequest) => void,
  onWorked: (worked: SessionWorked) => void,
  onInterrupted: (worked: SessionWorked) => void,
  onCompaction: (event: ViewCompaction) => void,
  autocompact: AutocompactSettings | null,
  copy: TerminalCopy,
  signal?: AbortSignal,
  images: readonly ImageAttachment[] = [],
  onToolDelta?: (id: string, name: string, text: string) => void,
  onTasks?: (items: readonly { readonly title: string; readonly status: 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed' }[]) => void,
  onSteer?: (text: string) => void,
): Promise<void> {
  const options = signal === undefined ? {} : { signal }
  const payload = {
    text,
    language: copy.language,
    ...(effort === null ? {} : { effort }),
    ...(autocompact === null ? {} : { autocompact }),
    ...(images.length === 0 ? {} : { images }),
  }

  for await (const event of clients.loop.stream('turn', payload, options)) {
    const chunk = event as {
      readonly type?: string
      readonly text?: string
      readonly name?: string
      readonly output?: string
      readonly inputTokens?: number
      readonly outputTokens?: number
      readonly contextWindow?: number
      readonly sessionTokens?: number
      readonly id?: string
      readonly question?: string
      readonly options?: readonly string[]
      readonly allowInput?: boolean
      readonly tool?: string
      readonly kind?: string
      readonly args?: unknown
      readonly reason?: string
      readonly durationMs?: number
      readonly tokens?: number
      readonly task?: string
      readonly status?: string
      readonly phase?: string
      readonly items?: readonly { readonly title: string; readonly status: 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed' }[]
    }

    if (chunk.type === 'tasks' && Array.isArray(chunk.items)) {
      onTasks?.(chunk.items)
    }
    if (chunk.type === 'steer' && typeof chunk.text === 'string') {
      onSteer?.(chunk.text)
    }
    if (chunk.type === 'text') onText(chunk.text ?? '')
    if (chunk.type === 'thinking') {
      const thinking = chunk.text ?? ''
      if (thinking.length > 0) onThinking(thinking)
    }
    if (chunk.type === 'tool.delta' && onToolDelta !== undefined) {
      const clean = stripAnsi(chunk.text ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
      if (clean.length > 0 && chunk.id !== undefined && chunk.id.length > 0) {
        onToolDelta(chunk.id, chunk.name ?? copy.common.tool, clean)
      }
    }
    if (chunk.type === 'tool') {
      onTool(chunk.name ?? copy.common.tool, chunk.output ?? '', chunk.question, chunk.id)
    }
    if (chunk.type === 'agent') {
      const phase =
        chunk.phase === 'start' ||
        chunk.phase === 'delta' ||
        chunk.phase === 'tool' ||
        chunk.phase === 'end'
          ? chunk.phase
          : null
      if (phase !== null) {
        const status =
          chunk.status === 'running' ||
          chunk.status === 'done' ||
          chunk.status === 'failed' ||
          chunk.status === 'cancelled'
            ? chunk.status
            : undefined
        onAgent({
          phase,
          id: chunk.id ?? '',
          name: chunk.name ?? copy.common.tool,
          ...(chunk.task === undefined ? {} : { task: chunk.task }),
          ...(chunk.text === undefined ? {} : { text: chunk.text }),
          ...(chunk.tool === undefined ? {} : { tool: chunk.tool }),
          ...(chunk.output === undefined ? {} : { output: chunk.output }),
          ...(status === undefined ? {} : { status }),
        })
      }
    }
    if (chunk.type === 'ask') {
      onAsk({
        id: chunk.id ?? '',
        question: chunk.question ?? '',
        options: Array.isArray(chunk.options) ? chunk.options : [],
        allowInput: chunk.allowInput !== false,
      })
    }
    if (chunk.type === 'approval') {
      onApproval({
        id: chunk.id ?? '',
        tool: chunk.tool ?? copy.common.tool,
        kind: chunk.kind ?? 'unknown',
        args: chunk.args,
        reason: chunk.reason ?? '',
      })
    }
    if (chunk.type === 'worked') {
      onWorked({ durationMs: chunk.durationMs ?? 0, tokens: chunk.tokens ?? 0 })
    }
    if (chunk.type === 'interrupted') {
      onInterrupted({ durationMs: chunk.durationMs ?? 0, tokens: chunk.tokens ?? 0 })
    }
    if (chunk.type === 'compaction') {
      if (
        chunk.phase === 'start' ||
        chunk.phase === 'done' ||
        chunk.phase === 'failed' ||
        chunk.phase === 'interrupted'
      ) {
        onCompaction({
          phase: chunk.phase === 'start' ? 'running' : chunk.phase,
          ...(chunk.text === undefined ? {} : { text: chunk.text }),
        })
      }
    }
    if (chunk.type === 'usage') {
      onUsage({
        type: 'usage',
        inputTokens: chunk.inputTokens ?? 0,
        outputTokens: chunk.outputTokens ?? 0,
        contextWindow: chunk.contextWindow ?? 0,
        sessionTokens: chunk.sessionTokens ?? 0,
      })
    }
  }
}

export async function executeCommand(
  shared: SharedState,
  text: string,
  ask: Ask,
  confirmDanger?: DangerConfirm,
  copy: TerminalCopy = terminalCopy('en'),
): Promise<string | null> {
  if (!text.startsWith('/')) return null

  const command = text.split(' ')[0] ?? ''
  const rest = text.slice(command.length).trim()
  const { clients } = shared

  if (command === WORKFLOW_COMMAND) {
    return workflowCopy(copy.language).interactiveOnly
  }

  switch (command) {
    case '/help':
      return [
        copy.command.helpTitle,
        ...commandsFor(copy.language).map((entry) => `  ${entry.name}  ${entry.description}`),
      ].join('\n')

    case '/cost': {
      const cost = formatUsd(costOf(shared.sessionInput, shared.sessionOutput, shared.prices))
      const configured =
        shared.prices.inputPerMillion > 0 || shared.prices.outputPerMillion > 0
      return [
        copy.command.costUsage(shared.sessionInput, shared.sessionOutput),
        copy.command.costPrice(shared.prices.inputPerMillion, shared.prices.outputPerMillion),
        configured ? copy.command.costEstimate(cost) : copy.command.costUnconfigured,
      ].join('\n')
    }

    case '/recap': {
      const recap = await clients.generateRecapText(copy.language)
      if (recap === null) return copy.command.recapNothing
      const info = (await clients.loop.call('sessionInfo', {})) as {
        id?: string
        messages?: number
      }
      if ((info.id ?? '').length > 0) {
        saveRecap(xationHome(), info.id ?? '', info.messages ?? 0, recap)
      }
      return copy.command.recap(recap)
    }

    case '/copy': {
      const answer = shared.lastAnswer.trim()
      if (answer.length === 0) return copy.command.copyNothing
      const args = parseCopyArgs(rest)
      if (args.kind === 'invalid') return copy.command.copyInvalidUsage
      const segments = extractCopySegments(answer)
      if (args.kind === 'default') {
        try {
          copyText(answer, copy)
          return copy.command.copied(answer.length)
        } catch (error) {
          return messageOf(error)
        }
      }
      if (args.kind === 'list') {
        return [
          copy.command.copyListTitle,
          ...segments.map((segment) => `  ${copySegmentSummary(segment, copy)}`),
        ].join('\n')
      }
      const segment = segments[args.index - 1]
      if (segment === undefined) {
        return copy.command.copySegmentMissing(args.index, segments.length)
      }
      const kind = copySegmentKindLabel(segment, copy)
      if (args.kind === 'copy') {
        try {
          copyText(segment.text, copy)
          return copy.command.copiedSegment(segment.index, kind, segment.text.length)
        } catch (error) {
          return messageOf(error)
        }
      }
      try {
        const target = path.resolve(currentWorkspacePath(), args.path)
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(
          target,
          segment.text.endsWith('\n') ? segment.text : `${segment.text}\n`,
          'utf8',
        )
        return copy.command.copyWritten(segment.index, target, segment.text.length)
      } catch (error) {
        return messageOf(error)
      }
    }

    case '/write': {
      const space = rest.indexOf(' ')
      if (space === -1) return copy.command.writeUsage
      const target = rest.slice(0, space)
      const content = rest.slice(space + 1)
      const verdict = await clients.decide('write', 'edit')
      if (verdict.decision === 'deny') return copy.command.denied(verdict.reason)
      if (verdict.decision === 'ask') {
        const previous = await readPrevious(clients, target)
        const approved = await ask(verdict.reason, {
          title: copy.command.writeTitle(target),
          lines: previewDiff(previous, content, copy),
        })
        if (!approved) return copy.common.cancelled
        await clients.policy.call('allowForSession', { name: 'write' })
      }
      return runTool(clients, 'write', { path: target, content })
    }

    default:
      break
  }

  if (clients.commands === undefined) return null

  const basePayload = {
    text,
    language: copy.language,
    lastAnswer: shared.lastAnswer,
    sessionInput: shared.sessionInput,
    sessionOutput: shared.sessionOutput,
  }
  const result = (await clients.commands.call('execute', basePayload)) as CommandHubResponse
  if (!result.handled) return null

  if (result.workspace !== undefined) {
    syncWorkspaceLocal(result.workspace)
  }
  if (result.mode !== undefined) {
    shared.mode = result.mode
    if (result.planModeActive !== undefined) shared.planModeActive = result.planModeActive
  }
  if (command === '/mode' && rest === 'reload') {
    await refreshModes(shared)
  }
  if (result.clearedSession === true) {
    shared.lastAnswer = ''
    shared.sessionInput = 0
    shared.sessionOutput = 0
    if (shared.modelStateLoaded && shared.modelState.sessionOverride !== null) {
      await refreshModelState(shared)
    }
  }
  if (command === '/model' || command === '/models') {
    await refreshModelState(shared)
  } else if (command === '/resume' && shared.modelStateLoaded && shared.modelState.sessionOverride !== null) {
    await refreshModelState(shared)
  }

  if (result.marketBlocked !== undefined && confirmDanger !== undefined) {
    const blocked = result.marketBlocked
    const dependents = normalizeDependents(blocked.dependents)
    const lines = [
      copy.command.marketRemoveInUse(blocked.name),
      ...dependents.map(
        (entry) => `  ${copy.market.dependent(entry.plugin, entry.optional)}`,
      ),
      '',
      copy.command.marketRemoveWarning,
      '',
      copy.market.dangerAccept,
    ]
    const confirmed = await confirmDanger(
      copy.command.marketDangerTitle,
      lines,
      copy.command.marketRemoveAction(blocked.name),
    )
    if (!confirmed) return copy.command.marketRemoveCancelled
    const forced = (await clients.commands.call('execute', {
      ...basePayload,
      forceDanger: true,
    })) as CommandHubResponse
    return forced.output
  }

  return result.output
}
