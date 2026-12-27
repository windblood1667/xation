import readline from 'node:readline'
import fs from 'node:fs'
import path from 'node:path'

import { spawn, spawnSync } from 'node:child_process'
import { createWheelScroll } from './wheel.ts'
import { serve, xationHome } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import type {
  EffortLevel,
  ImageAttachment,
} from './contracts/chat-model/types.ts'
import type { SessionUsage, SessionWorked } from './contracts/session/types.ts'
import {
  applyEvent,
  applyKey,
  clampSelect,
  CLAUDE_COLORS,
  colorEnabled,
  commandSuggestions,
  commandsFor,
  completeCommand,
  contextTone,
  createEditor,
  createInlineInput,
  createRenderer,
  createTheme,
  DEFAULT_THEME_LAYOUT,
  estimateTokens,
  formatDuration,
  formatTokens,
  interruptSummary,
  initialState,
  inlineInputKey,
  moveSelect,
  padToWidth,
  parseKeyChunk,
  readMode,
  selectRows,
  textWidth,
  writeMode,
} from '../../tui/src/index.ts'
import type {
  InlineInput,
  Key,
  LayoutTheme,
  ListHit,
  Renderer,
  ScrollbarTarget,
  Theme,
  ThemeColors,
  TuiLanguage,
  ViewCompaction,
  ViewEvent,
  ViewMessage,
  ViewModal,
  ViewSetup,
} from '../../tui/src/index.ts'
import {
  DEFAULT_TUI_CONFIG,
  fillTemplate,
  listThemeNames,
  loadResolvedTheme,
  loadTuiConfig,
  saveTuiConfig,
} from './config.ts'
import type { TuiConfig } from './config.ts'
import { terminalCopy } from './copy.ts'
import type { TerminalCopy } from './copy.ts'
import { testConnection } from './connectivity.ts'
import { startUiContributions } from './ui-contributions.ts'
import { installTerminalGuard } from './terminal-guard.ts'
import { appendHistory, loadHistory, searchHistory } from './history.ts'
import { isTrusted, trustDirectory, trustPath } from './trust.ts'
import {
  clearPlanState,
  deletePlan,
  listPlans,
  loadPlanState,
  readPlan,
  savePlan,
  savePlanState,
} from './plans.ts'
import { workflowCopy } from './workflow-copy.ts'
import { agentCopy } from './agent-copy.ts'
import { WORKFLOW_COMMAND, parsePlanCommand } from './workflow-command.ts'
import { WorkflowSession } from './workflow-session.ts'
import {
  AttachmentSession,
  attachmentCount,
  attachmentDetachUsage,
  attachmentUsage,
  attachedNotice,
  detachedAllNotice,
  detachedOneNotice,
  invalidAttachmentIndexNotice,
  noAttachmentsNotice,
} from './attachments.ts'
import type { LoadedImage } from './attachments.ts'
import { costOf, formatUsd, pricesFrom } from './cost.ts'
import { installGit, installLocal, listInstalled, removePlugin } from './marketplace.ts'
import { createTurnView } from './view.ts'
import { initProjectMemory } from './init.ts'
import { loadRecap, saveRecap } from './recap.ts'
import { createRecapRequest } from './recap-request.ts'
import { filterPanelLines, panelKeyAction } from './panel-focus.ts'
import type { PanelFocus } from './panel-focus.ts'
import { buildContextReport, compactionLinePercent } from './context-report.ts'
import type { AutocompactSettings, ContextReport } from './context-report.ts'
import { createUsagePanel } from './usage-panel.ts'
import { paintContextInfoLine, paintInfoLine } from './info-line.ts'
import { createWorkspaceSwitch } from './workspace.ts'
import type { ModeListResult, ModeProfile, ModeSetResult, ModeSummary } from './contracts/mode/types.ts'
import { messageOf, UserFacingError } from './message.ts'
import { approvalPrompt } from './approval.ts'
import type { ApprovalRequest } from './approval.ts'
import { isCancelKey, resolveKeybinding } from './keybindings.ts'
import { sessionUsageFromRecords } from './session-usage.ts'
import { buildHistoryMessages } from './session-history.ts'
import {
  DEFAULT_MODEL_PROTOCOL,
  MODEL_PROFILES_KEY,
  activeModelProfile,
  createModelProfile,
  filterModelProfiles,
  findProviderGroup,
  mergeActiveProfile,
  modelProfileSettings,
  normalizeModelProtocol,
  parseModelProfiles,
  profileLabel,
  protocolBadge,
  resolveModelQuery,
  serializeModelProfiles,
  upsertModelProfile,
} from './model-profiles.ts'
import type { ModelProfile, ProviderGroup } from './model-profiles.ts'
import { PROVIDERS_KEY, deleteModelRevision, deleteProviderRevision, discoverModels, persistDeletion, persistRevision, providerGroups, readProviders, reviseProvider, sameModelProfile, sameProvider, saveProvider, validEndpoint } from './providers.ts'
import type { DeletionRevision, Provider } from './providers.ts'
import { EFFORT_LEVELS, effortChoices, effortHasSplash, isEffortLevel, parseEffort } from './effort-levels.ts'
import {
  clearModelOverrideSettings,
  modelOverridePresent,
  modelOverrideSettings,
  parseSessionModelCommand,
} from './model-override.ts'
import { extractCopySegments, parseCopyArgs } from './copy-segments.ts'
import { copyToClipboard as copyText } from './clipboard.ts'
import type { CopySegment } from './copy-segments.ts'
import { formatSessionExport, planExport, writeExport } from './export-session.ts'
import { collectGitDiff } from './git-diff.ts'

type Ask = (reason: string, modal: ViewModal) => Promise<boolean>
type DangerConfirm = (title: string, lines: readonly string[], action: string) => Promise<boolean>

interface Verdict {
  readonly decision: 'allow' | 'deny' | 'ask'
  readonly reason: string
}

interface SetupField {
  readonly key: string
  readonly label: string
  readonly secret?: boolean
}

interface Preset {
  readonly id: string
  readonly label: string
  readonly baseUrl: string
  readonly model: string
  readonly protocol?: string
}

type ProviderChoice =
  | { readonly kind: 'group'; readonly group: ProviderGroup }
  | { readonly kind: 'preset'; readonly preset: Preset }
  | { readonly kind: 'connect' }

type ModelPickerChoice =
  | { readonly kind: 'scope'; readonly group: ProviderGroup }
  | { readonly kind: 'refresh'; readonly group: ProviderGroup }
  | { readonly kind: 'profile'; readonly profile: ModelProfile }
  | { readonly kind: 'new'; readonly template: ModelProfile; readonly model: string }
  | { readonly kind: 'providers' }
  | { readonly kind: 'connect' }

type PendingActionMenu =
  | { readonly kind: 'provider'; readonly group: ProviderGroup; readonly index: number }
  | { readonly kind: 'model'; readonly profile: ModelProfile; readonly index: number }

interface SessionSummary {
  readonly id: string
  readonly turns?: number
  readonly at: number
  readonly preview: string
  readonly storage?: string
}

interface SessionRecord {
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  readonly content: string
  readonly toolCalls?: unknown
  readonly toolCallId?: string
  readonly toolName?: string
  readonly at?: number
  readonly usage?: SessionUsage
  readonly worked?: SessionWorked
}

interface SessionRecords {
  readonly id: string
  readonly records: readonly SessionRecord[]
}

type RewindMode = 'both' | 'conversation' | 'files' | 'summary'

type StorageAction =
  | { readonly type: 'clear' }
  | { readonly type: 'convert'; readonly sessionId: string }

const REWIND_MODES: readonly RewindMode[] = ['both', 'conversation', 'files', 'summary']

const KEY_SEQUENCE_FLUSH_MS = 30

interface SettingItem {
  readonly key: string
  readonly label: string
  readonly kind: 'boolean' | 'choice' | 'text' | 'secret'
  readonly values?: readonly string[]
  readonly defaultValue?: string
}

interface PluginStatus {
  readonly name: string
  readonly version: string
  readonly state: string
  readonly provides?: Record<string, string>
  readonly requires?: Record<string, string>
  readonly reason?: string
}

function storageLabel(storage: string, copy: TerminalCopy): string {
  if (storage === 'jsonl') return copy.storage.jsonl
  if (storage === 'tree') return copy.storage.tree
  if (storage === 'memory') return copy.storage.memory
  return storage.length > 0 ? storage : copy.storage.unknown
}

function kernelVersion(): string {
  try {
    return fs.readFileSync(path.join(xationHome(), 'version'), 'utf8').trim() || 'dev'
  } catch {
    return 'dev'
  }
}

function mcpSource(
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

function openExternal(url: string): void {
  if (!/^https?:\/\//.test(url)) return
  const command =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]
  try {
    spawn(command[0] as string, command[1] as string[], {
      detached: true,
      stdio: 'ignore',
    }).unref()
  } catch {
    // 打开浏览器失败时不影响终端交互
  }
}

function needsConfig(error: string): boolean {
  return /未配置模型|not configured|XATION_BASE_URL|XATION_API_KEY|XATION_MODEL/i.test(error)
}

const DEFAULT_EFFORT_LEVELS: readonly EffortLevel[] = effortChoices(undefined)

async function refreshEffortLevels(): Promise<void> {
  try {
    const info = (await model.call('describe', {})) as { efforts?: unknown } | null
    effortLevels = effortChoices(info?.efforts)
  } catch {
    // 旧模型插件没有 describe；使用默认档位回退
    effortLevels = [...DEFAULT_EFFORT_LEVELS]
  }
  if (effort !== null && !effortLevels.includes(effort)) effort = null
}

const MODEL_ENV_KEYS = [
  'XATION_BASE_URL',
  'XATION_API_KEY',
  'XATION_MODEL',
  'XATION_MODEL_PROTOCOL',
] as const

function hasModelEnvOverride(): boolean {
  return MODEL_ENV_KEYS.some((key) => (process.env[key] ?? '').length > 0)
}

function knownProviders(): ProviderGroup[] {
  const profiles = activeProfile.baseUrl.length > 0 && activeProfile.model.length > 0
    ? mergeActiveProfile(modelProfiles, activeProfile)
    : [...modelProfiles]
  return providerGroups(profiles, providers)
}

function knownModelProfiles(): ModelProfile[] {
  return knownProviders().flatMap(group => group.profiles)
}

async function storeProvider(provider: Provider): Promise<void> {
  const next = saveProvider(providers, provider)
  await settings.call('set', { key: PROVIDERS_KEY, value: JSON.stringify(next) })
  providers = next
}

function isActiveModelProfile(profile: ModelProfile): boolean {
  return profile.baseUrl === activeProfile.baseUrl && profile.model === activeProfile.model
}

async function writeActiveModelSettings(profile: ModelProfile): Promise<void> {
  for (const item of modelProfileSettings(profile)) {
    await settings.call('set', { key: item.key, value: item.value })
  }
}

async function restoreActiveModelSettings(profile: ModelProfile): Promise<string[]> {
  const failures: string[] = []
  for (const item of modelProfileSettings(profile)) {
    try {
      await settings.call('set', { key: item.key, value: item.value })
    } catch (error) {
      failures.push(`${item.key}: ${messageOf(error)}`)
    }
  }
  return failures
}

async function writeModelOverrideSettings(profile: ModelProfile): Promise<void> {
  for (const item of modelOverrideSettings(profile)) {
    await settings.call('set', { key: item.key, value: item.value })
  }
}

async function clearModelOverrideKeys(): Promise<void> {
  for (const item of clearModelOverrideSettings()) {
    await settings.call('set', { key: item.key, value: item.value })
  }
}

async function applySessionModelProfile(profile: ModelProfile): Promise<void> {
  await writeModelOverrideSettings(profile)
  sessionOverride = profile
  activeProfile = profile
  modelName = profile.model
  await refreshEffortLevels()
}

async function clearSessionModelOverride(): Promise<void> {
  if (sessionOverride === null) return
  await clearModelOverrideKeys()
  sessionOverride = null
  activeProfile = baseProfile
  modelName = baseProfile.model
  await refreshEffortLevels()
}

async function runSessionModelCommand(
  rest: string,
  text: TerminalCopy,
): Promise<string | null> {
  const command = parseSessionModelCommand(rest)
  if (command.kind === 'not-session') return null
  if (command.kind === 'status') {
    return sessionOverride === null
      ? text.command.currentModel(profileLabel(activeProfile) || text.common.unknown)
      : text.view.modelSessionStatus(profileLabel(sessionOverride))
  }
  if (command.kind === 'clear') {
    if (sessionOverride === null) return text.view.modelSessionNone
    await clearSessionModelOverride()
    return text.view.modelSessionCleared
  }
  if (hasModelEnvOverride()) throw new UserFacingError(text.view.modelPinned)
  const resolution = resolveModelQuery(knownModelProfiles(), command.query)
  if (resolution.kind === 'profile') {
    await applySessionModelProfile(resolution.profile)
    return text.view.modelSessionSet(profileLabel(resolution.profile))
  }
  if (resolution.kind === 'provider') {
    throw new UserFacingError(
      text.view.modelSessionAmbiguous(
        resolution.group.profiles.map(profileLabel).join(text.common.listSeparator),
      ),
    )
  }
  if (resolution.kind === 'ambiguous') {
    throw new UserFacingError(
      text.view.modelSessionAmbiguous(
        resolution.profiles.map(profileLabel).join(text.common.listSeparator),
      ),
    )
  }
  const template = activeProfile
  if (template.baseUrl.length === 0 || template.provider.length === 0) {
    throw new UserFacingError(text.command.modelNotConfigured)
  }
  const next = createModelProfile({
    provider: template.provider,
    baseUrl: template.baseUrl,
    apiKey: template.apiKey,
    model: command.query,
    protocol: template.protocol,
    verified: false,
  })
  if (next === null) throw new UserFacingError(text.view.modelSessionUnsupported(command.query))
  await applySessionModelProfile(next)
  return text.view.modelSessionSet(profileLabel(next))
}

async function activateModelProfile(profile: ModelProfile, text: TerminalCopy): Promise<void> {
  const previous = baseProfile
  const previousOverride = sessionOverride
  const sameIdentity =
    previous.provider === profile.provider &&
    previous.baseUrl === profile.baseUrl &&
    previous.model === profile.model
  const previousSaved = modelProfiles.some(
    (saved) =>
      saved.provider === previous.provider &&
      saved.baseUrl === previous.baseUrl &&
      saved.model === previous.model,
  )
  if (
    !sameIdentity &&
    previous.provider.length > 0 &&
    previous.baseUrl.length > 0 &&
    previous.model.length > 0 &&
    !previousSaved
  ) {
    await persistModelProfile(previous)
  }
  try {
    await writeActiveModelSettings(profile)
    if (previousOverride !== null) await clearModelOverrideKeys()
  } catch (error) {
    const failures = await restoreActiveModelSettings(previous)
    if (previousOverride !== null) {
      try {
        await writeModelOverrideSettings(previousOverride)
      } catch (overrideError) {
        failures.push(messageOf(overrideError))
      }
    }
    if (failures.length > 0) {
      throw new UserFacingError(
        text.view.modelRollbackFailed(
          messageOf(error),
          failures.join(text.common.clause),
        ),
      )
    }
    throw error
  }
  sessionOverride = null
  baseProfile = profile
  activeProfile = profile
  modelName = profile.model
}

async function persistModelProfile(profile: ModelProfile): Promise<void> {
  const next = upsertModelProfile(modelProfiles, profile)
  await settings.call('set', {
    key: MODEL_PROFILES_KEY,
    value: serializeModelProfiles(next),
  })
  modelProfiles = next
}

async function saveAndActivateModelProfile(
  profile: ModelProfile,
  text: TerminalCopy,
): Promise<void> {
  await persistModelProfile(profile)
  await activateModelProfile(profile, text)
}

interface UsageEvent {
  readonly type: 'usage'
  readonly inputTokens: number
  readonly outputTokens: number
  readonly contextWindow: number
  readonly sessionTokens: number
}

interface AgentStreamEvent {
  readonly phase: 'start' | 'delta' | 'tool' | 'end'
  readonly id: string
  readonly name: string
  readonly task?: string
  readonly text?: string
  readonly tool?: string
  readonly output?: string
  readonly status?: 'running' | 'done' | 'failed' | 'cancelled'
}

let loop: Client
let tools: Client
let policy: Client
let modeClient: Client
let host: Client
let setup: Client
let diagnostics: Client
let settings: Client
let model: Client
let jobs: Client
let subagent: Client | undefined
let mode = 'unknown'
let modes: string[] = []
let modeSummaries: ModeSummary[] = []
let previousModeBeforeWorkflow = ''
let effort: EffortLevel | null = null
let effortLevels: EffortLevel[] = [...DEFAULT_EFFORT_LEVELS]
let lastAnswer = ''
let sessionInput = 0
let sessionOutput = 0
let modelName = ''
let modelProfiles: ModelProfile[] = []
let providers: Provider[] = []
let activeProfile: ModelProfile = {
  provider: '',
  baseUrl: '',
  apiKey: '',
  model: '',
  protocol: DEFAULT_MODEL_PROTOCOL,
  verified: false,
}
let baseProfile: ModelProfile = activeProfile
let sessionOverride: ModelProfile | null = null
const workflow = new WorkflowSession()
let planModeActive = false

const runtime = await serve({
  name: 'channel-terminal',
  version: '0.0.1',
  provides: { channel: '1.0.0' },
  optionalRequires: { 'usage-calendar': '^1.0.0', subagent: '^1.0.0' },
  requires: {
    'chat-loop': '^1.0.0',
    'chat-model': '^1.0.0',
    jobs: '^1.0.0',
    tool: '^1.0.0',
    policy: '^1.0.0',
    mode: '^1.0.0',
    host: '^1.0.0',
    setup: '^1.0.0',
    settings: '^1.0.0',
    diagnostics: '^1.0.0',
  },
  methods: {},
})

loop = runtime.client('chat-loop')
tools = runtime.client('tool')
policy = runtime.client('policy')
modeClient = runtime.client('mode')
host = runtime.client('host')
setup = runtime.client('setup')
settings = runtime.client('settings')
diagnostics = runtime.client('diagnostics')
model = runtime.client('chat-model')
jobs = runtime.client('jobs')
subagent = runtime.has('subagent') ? runtime.client('subagent') : undefined

const switchWorkspace = createWorkspaceSwitch(loop, tools, policy, jobs, modeClient)
const generateRecapText = createRecapRequest(settings, loop)

function applyModeList(result: ModeListResult | null): void {
  if (result === null || !Array.isArray(result.modes)) return
  modeSummaries = [...result.modes]
  const names = modeSummaries.map((entry) => entry.name)
  if (names.length > 0) modes = names
}

try {
  const active = (await modeClient.call('current', {})) as ModeProfile
  mode = active.name
  planModeActive = active.isPlan
} catch {
  mode = String(await policy.call('getMode', {}))
  planModeActive = Boolean(await policy.call('isPlanMode', {}))
}
try {
  const listed = (await modeClient.call('list', {})) as ModeListResult
  applyModeList(listed)
} catch {
  modes = [mode]
}
const storedSettings = (await settings.call('all', {})) as Record<string, string>
if (modelOverridePresent(storedSettings)) {
  // “仅本次会话”的切换不跨进程保留；上次异常退出残留的覆盖键在这里清掉
  await clearModelOverrideKeys()
}
effort = parseEffort(process.env['XATION_EFFORT'] ?? storedSettings['model.effort'])
await refreshEffortLevels()
modelProfiles = parseModelProfiles(storedSettings[MODEL_PROFILES_KEY])
providers = readProviders(storedSettings[PROVIDERS_KEY])
activeProfile = activeModelProfile(storedSettings, process.env, modelProfiles)
baseProfile = activeProfile
modelName = activeProfile.model
let prices = pricesFrom(process.env, storedSettings)
const startPlugins = await pluginLines()

async function pluginStatus(): Promise<PluginStatus[]> {
  return (await host.call('status', {})) as PluginStatus[]
}

function compactLine(plugin: PluginStatus): string {
  return `${plugin.name} ${plugin.state === 'active' ? '✓' : plugin.state}`
}

async function pluginLines(): Promise<string[]> {
  return (await pluginStatus()).map(compactLine)
}

async function pluginDetails(copy: TerminalCopy): Promise<string[]> {
  return (await pluginStatus()).map((plugin) => {
    const provides = Object.entries(plugin.provides ?? {})
      .map(([name, version]) => `${name}@${version}`)
      .join(', ')
    const requires = Object.entries(plugin.requires ?? {})
      .map(([name, range]) => `${name}@${range}`)
      .join(', ')

    const state = plugin.state === 'active' ? '✓' : plugin.state
    const parts = [`${plugin.name}@${plugin.version} ${state}`]
    if (provides.length > 0) parts.push(`${copy.pluginDetails.provides}: ${provides}`)
    if (requires.length > 0) parts.push(`${copy.pluginDetails.requires}: ${requires}`)
    if ((plugin.reason ?? '').length > 0) {
      parts.push(`${copy.pluginDetails.reason}: ${plugin.reason}`)
    }
    return parts.join('  ')
  })
}

async function setupFields(language: TuiLanguage): Promise<SetupField[]> {
  const fields = (await setup.call('fields', { language })) as Array<{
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

async function decide(name: string, kind: string): Promise<Verdict> {
  return (await policy.call('decide', { tool: { name, kind } })) as Verdict
}

async function runTool(name: string, args: Record<string, unknown>): Promise<string> {
  return String(await tools.call('call', { name, args }))
}

async function readPrevious(path: string): Promise<string | null> {
  try {
    return await runTool('read', { path })
  } catch {
    return null
  }
}

function previewDiff(previous: string | null, next: string, copy: TerminalCopy): string[] {
  const oldLines = previous === null ? [] : previous.split('\n')
  const nextLines = next.split('\n')
  const lines: string[] = []

  lines.push(
    previous === null ? copy.diff.newFile : copy.diff.oldLines(oldLines.length),
  )
  lines.push(copy.diff.newLines(nextLines.length))

  for (const line of nextLines.slice(0, 8)) lines.push(`+ ${line}`)
  if (nextLines.length > 8) lines.push(copy.diff.moreLines(nextLines.length - 8))

  return lines
}

async function turn(
  text: string,
  effort: EffortLevel | null,
  onText: (chunk: string) => void,
  onThinking: (chunk: string) => void,
  onUsage: (usage: UsageEvent) => void,
  onTool: (name: string, output: string, question?: string) => void,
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
): Promise<void> {
  const options = signal === undefined ? {} : { signal }
  const payload = {
    text,
    language: copy.language,
    ...(effort === null ? {} : { effort }),
    ...(autocompact === null ? {} : { autocompact }),
    ...(images.length === 0 ? {} : { images }),
  }

  for await (const event of loop.stream('turn', payload, options)) {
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
    }

    if (chunk.type === 'text') onText(chunk.text ?? '')
    if (chunk.type === 'thinking') {
      const thinking = chunk.text ?? ''
      if (thinking.length > 0) onThinking(thinking)
    }
    if (chunk.type === 'tool') {
      onTool(chunk.name ?? copy.common.tool, chunk.output ?? '', chunk.question)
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
      onWorked({
        durationMs: chunk.durationMs ?? 0,
        tokens: chunk.tokens ?? 0,
      })
    }
    if (chunk.type === 'interrupted') {
      onInterrupted({
        durationMs: chunk.durationMs ?? 0,
        tokens: chunk.tokens ?? 0,
      })
    }
    if (chunk.type === 'compaction') {
      if (chunk.phase === 'start' || chunk.phase === 'done' || chunk.phase === 'failed' || chunk.phase === 'interrupted') {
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

interface DependentInfo {
  readonly plugin: string
  readonly capability: string
  readonly optional: boolean
}

async function marketDependents(name: string): Promise<DependentInfo[]> {
  try {
    const info = (await host.call('dependents', { name })) as { dependents?: unknown }
    if (!Array.isArray(info.dependents)) return []
    return info.dependents.flatMap((entry) => {
      if (entry === null || typeof entry !== 'object') return []
      const record = entry as { plugin?: unknown; capability?: unknown; optional?: unknown }
      if (typeof record.plugin !== 'string' || typeof record.capability !== 'string') return []
      return [
        {
          plugin: record.plugin,
          capability: record.capability,
          optional: record.optional === true,
        },
      ]
    })
  } catch {
    // 状态读不到时按“没有消费者”处理；真正卸载时内核还会再检查一次
    return []
  }
}

function dependentLines(
  dependents: readonly DependentInfo[],
  copy: TerminalCopy,
): string[] {
  return dependents.map(
    (entry) => `  ${copy.market.dependent(entry.plugin, entry.capability, entry.optional)}`,
  )
}

function describeDependents(
  dependents: readonly DependentInfo[],
  copy: TerminalCopy,
): string {
  return dependents
    .map((entry) => copy.market.dependent(entry.plugin, entry.capability, entry.optional))
    .join(copy.common.clause)
}

function currentWorkspacePath(): string {
  return process.env['XATION_WORKSPACE'] ?? process.cwd()
}

function copySegmentKindLabel(segment: CopySegment, text: TerminalCopy): string {
  if (segment.kind === 'answer') return text.command.copyKindAnswer
  if (segment.kind === 'quote') return text.command.copyKindQuote
  return segment.language === undefined || segment.language.length === 0
    ? text.command.copyKindCode
    : `${text.command.copyKindCode} [${segment.language}]`
}

function copySegmentSummary(segment: CopySegment, text: TerminalCopy): string {
  return `${segment.index}. ${copySegmentKindLabel(segment, text)} (${segment.text.length})`
}

async function executeCommand(
  text: string,
  ask: Ask,
  confirmDanger?: DangerConfirm,
  copy: TerminalCopy = terminalCopy('en'),
): Promise<string | null> {
  if (!text.startsWith('/')) return null

  const command = text.split(' ')[0] ?? ''
  const rest = text.slice(command.length).trim()

  if (command === WORKFLOW_COMMAND) {
    return workflowCopy(copy.language).interactiveOnly
  }

  if (command === '/goal' && (rest === '' || rest === 'clear')) {
    let output = ''
    for await (const event of loop.stream('turn', { text, language: copy.language })) {
      if (event && typeof event === 'object' && 'text' in event && typeof event.text === 'string') {
        output += event.text
      }
    }
    return output.trim()
  }

  switch (command) {
    case '/help':
      return [
        copy.command.helpTitle,
        ...commandsFor(copy.language).map(
          (entry) => `  ${entry.name}  ${entry.description}`,
        ),
      ].join('\n')

    case '/mode': {
      if (rest.length === 0) {
        const summary = modeSummaries.find((entry) => entry.name === mode)
        if (summary === undefined) return copy.command.currentMode(mode)
        return [
          `${summary.name} (${summary.label})`,
          summary.description,
          `tools: ${summary.tools} · policy: ${summary.policy} · memory: ${summary.memory ? 'on' : 'off'}`,
        ].filter((line) => line.length > 0).join('\n')
      }
      if (rest === 'list') {
        try {
          const listed = (await modeClient.call('list', {})) as ModeListResult
          applyModeList(listed)
          const lines = listed.modes.map((entry) => {
            const mark = entry.name === listed.current ? '* ' : '  '
            return `${mark}${entry.name} [${entry.source}] tools=${entry.tools} policy=${entry.policy} — ${entry.description}`
          })
          return [...lines, ...listed.warnings.map((warning) => `! ${warning}`)].join('\n')
        } catch (error) {
          return messageOf(error)
        }
      }
      if (rest === 'reload') {
        try {
          const reloaded = (await modeClient.call('reload', {})) as ModeListResult
          applyModeList(reloaded)
          mode = reloaded.current
          return [
            `已重新加载 ${reloaded.modes.length} 个模式（当前：${reloaded.current}）`,
            ...reloaded.warnings.map((warning) => `! ${warning}`),
          ].join('\n')
        } catch (error) {
          return messageOf(error)
        }
      }
      try {
        const switched = (await modeClient.call('set', { name: rest })) as ModeSetResult
        mode = switched.mode.name
        planModeActive = switched.mode.isPlan
        return switched.warnings.map((warning) => `! ${warning}`).join('\n')
      } catch (error) {
        return messageOf(error)
      }
    }

    case '/plugins':
      return (await pluginDetails(copy)).join('\n')

    case '/version': {
      const plugins = await pluginStatus()
      return [
        copy.pluginDetails.kernel(kernelVersion()),
        ...plugins.map((plugin) =>
          copy.pluginDetails.entry(plugin.name, plugin.version, plugin.state),
        ),
      ].join('\n')
    }

    case '/status': {
      let plugins: PluginStatus[] = []
      try {
        plugins = await pluginStatus()
      } catch {
        // 插件状态不可用时，其余信息仍然值得显示
      }
      const active = plugins.filter((plugin) => plugin.state === 'active').length

      let modelLabel = copy.common.unknown
      try {
        const info = (await model.call('describe', {})) as {
          model?: unknown
          contextWindow?: unknown
        } | null
        if (info !== null && typeof info.model === 'string') {
          modelLabel = info.model
          if (typeof info.contextWindow === 'number') {
            modelLabel = copy.command.modelWithContext(info.model, info.contextWindow)
          }
        }
      } catch {
        // 模型插件可以不实现 describe
      }

      let sessionLine = copy.command.sessionNotStarted
      try {
        const status = (await loop.call('sessionStatus', {})) as {
          exists?: boolean
          id?: unknown
          turns?: unknown
          tokens?: unknown
          storage?: unknown
        }
        if (status.exists === true && typeof status.id === 'string') {
          const storage =
            typeof status.storage === 'string'
              ? storageLabel(status.storage, copy)
              : copy.common.unknown
          sessionLine = copy.command.sessionLine(
            status.id,
            typeof status.turns === 'number' ? status.turns : undefined,
            storage,
            Number(status.tokens ?? 0),
          )
        }
      } catch {
        sessionLine = copy.command.sessionUnavailable
      }

      const workspace = process.env['XATION_WORKSPACE'] ?? process.cwd()
      const lines = [
        copy.command.versionLine(kernelVersion(), active, plugins.length),
        copy.command.modelLine(
          activeProfile.provider.length > 0 && activeProfile.baseUrl.length > 0
            ? `${activeProfile.provider} / ${modelLabel}`
            : modelLabel,
        ),
        copy.command.workspaceLine(workspace),
        sessionLine,
        copy.command.trustLine(isTrusted(workspace)),
      ]

      try {
        const sources = (await tools.call('sources', {})) as Array<{
          name?: unknown
          info?: unknown
        }>
        const entry = mcpSource(sources)
        if (entry === undefined) {
          lines.push(copy.command.mcpPluginMissing)
        } else {
          const info = (entry.info ?? {}) as {
            configured?: unknown
            connected?: unknown
            warnings?: unknown
          }
          const configured = Array.isArray(info.configured) ? info.configured.length : 0
          const connected = Array.isArray(info.connected) ? info.connected.length : 0
          const warnings = Array.isArray(info.warnings) ? info.warnings.length : 0
          lines.push(copy.command.mcpConnected(connected, configured, warnings))
        }
      } catch {
        lines.push(copy.command.mcpUnavailable)
      }

      const failed = plugins.filter((plugin) => plugin.state !== 'active')
      if (failed.length > 0) {
        lines.push(
          copy.command.failedPlugins(
            failed
              .map((plugin) => `${plugin.name}(${plugin.state})`)
              .join(copy.common.listSeparator),
          ),
        )
      }

      return lines.join('\n')
    }

    case '/mcp': {
      if (rest.trim() === 'reload') {
        try {
          const sources = (await tools.call('sources', {})) as Array<{
            name?: unknown
            info?: unknown
          }>
          const entry = mcpSource(sources)
          if (entry === undefined) {
            return copy.command.mcpPluginMissing
          }
          const name = typeof entry.name === 'string' ? entry.name : ''
          if (name.length === 0) return copy.command.mcpSourceMissing
          const info = (await tools.call('reloadSource', { name })) as {
            warnings?: unknown
          }
          const warnings = Array.isArray(info.warnings)
            ? info.warnings.filter((value): value is string => typeof value === 'string')
            : []
          return copy.command.mcpReloaded(
            warnings.length > 0 ? `\n${warnings.join('\n')}` : '',
          )
        } catch (error) {
          return copy.command.mcpReloadFailed(messageOf(error))
        }
      }

      try {
        const sources = (await tools.call('sources', {})) as Array<{
          name?: unknown
          info?: unknown
        }>
        const entry = mcpSource(sources)
        if (entry === undefined) {
          return copy.command.mcpPluginMissing
        }

        const info = (entry.info ?? {}) as {
          files?: unknown
          configured?: unknown
          connected?: unknown
          tools?: unknown
          warnings?: unknown
        }
        const files = Array.isArray(info.files)
          ? info.files.filter((value): value is string => typeof value === 'string')
          : []
        const configured = Array.isArray(info.configured)
          ? info.configured.filter((value): value is string => typeof value === 'string')
          : []
        const connected = Array.isArray(info.connected)
          ? info.connected.filter((value): value is string => typeof value === 'string')
          : []
        const toolNames = Array.isArray(info.tools)
          ? info.tools.filter((value): value is string => typeof value === 'string')
          : []
        const warnings = Array.isArray(info.warnings)
          ? info.warnings.filter((value): value is string => typeof value === 'string')
          : []

        const lines = [copy.command.mcpFiles(files.length)]
        for (const file of files) lines.push(`  ✓ ${file}`)
        lines.push(copy.command.mcpServers(connected.length, configured.length))
        for (const name of configured) {
          const isConnected = connected.includes(name)
          const count = toolNames.filter((tool) => tool.startsWith(`mcp__${name}__`)).length
          lines.push(
            `  ${isConnected ? '✓' : '✗'} ${name}${isConnected ? copy.command.mcpTools(count) : ''}`,
          )
        }
        for (const warning of warnings) lines.push(`  ! ${warning}`)
        return lines.join('\n')
      } catch (error) {
        return copy.command.mcpReadFailed(messageOf(error))
      }
    }

    case '/events': {
      const recent = (await diagnostics.call('recent', { limit: 50 }, { idempotent: true })) as Array<{
        topic: string
        at: number
      }>
      if (recent.length === 0) return copy.command.noToolEvents
      return recent.map((event) => `${new Date(event.at).toISOString()}  ${event.topic}`).join('\n')
    }

    case '/session': {
      const info = (await loop.call('sessionInfo', {})) as {
        id: string
        resumed: boolean
        turns?: number
      }
      const current = (await loop.call('sessionStorage', {})) as {
        storage?: string | null
      }
      const storage =
        current.storage === null || current.storage === undefined
          ? copy.common.unknown
          : storageLabel(current.storage, copy)
      return copy.command.sessionInfo(info.id, info.resumed, info.turns, storage)
    }

    case '/rewind':
      return copy.command.rewindPipeHint

    case '/cd': {
      const target = rest.trim()
      if (target.length === 0) {
        return copy.command.currentWorkspace(process.env['XATION_WORKSPACE'] ?? process.cwd())
      }
      return (await switchWorkspace(target, copy.language)).message
    }

    case '/init':
      return copy.command.initPipeHint

    case '/doctor':
      return copy.command.doctorPipeHint

    case '/autocompact':
      return copy.command.autocompactPipeHint

    case '/clear': {
      const storage = rest.trim()
      const result = (await loop.call(
        'clear',
        storage.length > 0 ? { storage } : {},
      )) as { id: string }
      try {
        await clearSessionModelOverride()
      } catch (error) {
        return copy.view.modelSwitchFailed(messageOf(error))
      }
      return copy.command.startedSession(
        result.id,
        storage.length > 0 ? storageLabel(storage, copy) : null,
      )
    }

    case '/compact': {
      const result = (await loop.call('compact', {})) as {
        dropped: number
        messages: number
        summarized: boolean
      }
      if (result.dropped === 0) return copy.command.compactNothing
      return result.summarized
        ? copy.command.compactSummarized(result.dropped, result.messages)
        : copy.command.compactDropped(result.dropped, result.messages)
    }

    case '/recap': {
      const recap = await generateRecapText(copy.language)
      if (recap === null) return copy.command.recapNothing
      const info = (await loop.call('sessionInfo', {})) as {
        id?: string
        messages?: number
      }
      if ((info.id ?? '').length > 0) {
        saveRecap(xationHome(), info.id ?? '', info.messages ?? 0, recap)
      }
      return copy.command.recap(recap)
    }

    case '/provider': {
      if (rest.length === 0) return copy.command.providerPipeHint
      if (hasModelEnvOverride()) return copy.view.modelPinned
      try {
        const group = findProviderGroup(knownProviders(), rest)
        if (group === null) return copy.view.providerUnknown(rest)
        return copy.picker.providerSummary(group.profiles.length, group.baseUrl)
      } catch (error) {
        return copy.view.modelSwitchFailed(messageOf(error))
      }
    }

    case '/connect':
      return copy.command.connectPipeHint

    case '/sessions': {
      const list = (await loop.call('sessions', {})) as SessionSummary[]
      if (!Array.isArray(list) || list.length === 0) return copy.command.noSavedSessions
      return list
        .map(
          (entry, index) =>
            copy.command.sessionEntry(
              index + 1,
              entry.storage === undefined
                ? ''
                : `[${storageLabel(entry.storage, copy)}] `,
              entry.id,
              entry.turns,
              entry.preview,
            ),
        )
        .join('\n')
    }

    case '/storage': {
      try {
        const info = (await loop.call('sessionBackends', {})) as {
          available?: string[]
          default?: string
        }
        const current = (await loop.call('sessionStorage', {})) as {
          storage?: string | null
        }
        const available = Array.isArray(info.available) ? info.available : []
        if (available.length === 0) {
          return copy.command.noStoragePlugins
        }
        return [
          copy.command.storageAvailable(
            available
              .map((storage) => storageLabel(storage, copy))
              .join(copy.common.listSeparator),
          ),
          copy.command.storageDefault(storageLabel(info.default ?? '', copy)),
          copy.command.storageCurrent(
            current.storage === null || current.storage === undefined
              ? copy.common.unknown
              : storageLabel(current.storage, copy),
          ),
        ].join('\n')
      } catch (error) {
        return messageOf(error)
      }
    }

    case '/convert': {
      const parts = rest.split(/\s+/).filter((part) => part.length > 0)
      const storage = parts[0] ?? ''
      const target = parts[1] ?? 'current'
      if (storage.length === 0) {
        return copy.command.convertUsage
      }
      let sessionId = target
      if (sessionId === 'current') {
        const info = (await loop.call('sessionInfo', {})) as { id?: string }
        sessionId = info.id ?? ''
      }
      if (sessionId.length === 0) return copy.command.noSessionToConvert
      try {
        const result = (await loop.call('convertSession', {
          sessionId,
          storage,
        })) as {
          readonly from: string
          readonly to: string
          readonly records: number
          readonly converted: boolean
        }
        if (!result.converted) {
          return copy.command.sessionAlreadyUses(
            sessionId,
            storageLabel(result.to, copy),
          )
        }
        return copy.command.sessionConverted(
          sessionId,
          storageLabel(result.from, copy),
          storageLabel(result.to, copy),
          result.records,
        )
      } catch (error) {
        return messageOf(error)
      }
    }

    case '/resume': {
      if (rest.length === 0) return copy.command.resumeUsage
      try {
        await loop.call(
          'resume',
          rest === 'latest' ? { latest: true } : { sessionId: rest },
        )
        await clearSessionModelOverride()
        return ''
      } catch (error) {
        return messageOf(error)
      }
    }

    case '/undo': {
      return runTool('rewind', rest.length > 0 ? { path: rest } : {})
    }

    case '/history': {
      const entries = searchHistory(rest, 20)
      if (entries.length === 0) return copy.command.noHistoryMatches
      return entries.map((entry) => `${new Date(entry.at).toISOString()}  ${entry.text}`).join('\n')
    }

    case '/skills': {
      const action = rest.split(/\s+/)[0] ?? ''
      const name = rest.slice(action.length).trim()
      const list = (await loop.call('skills', {})) as Array<{
        name?: unknown
        description?: unknown
        body?: unknown
        enabled?: unknown
      }>
      const entries = Array.isArray(list) ? list : []
      if (rest.length === 0 || action === 'list') {
        if (entries.length === 0) {
          return copy.command.noSkills(path.join(xationHome(), 'skills'))
        }
        return [
          copy.command.skillsTitle,
          ...entries.map((entry) => {
            const enabled = entry.enabled !== false
            return `  ${enabled ? '✓' : '✗'} ${String(entry.name ?? '')}  ${String(entry.description ?? '')}  (${enabled ? copy.command.skillEnabled : copy.command.skillDisabled})`
          }),
        ].join('\n')
      }
      if (action === 'show') {
        const entry = entries.find((item) => String(item.name ?? '') === name)
        if (entry === undefined) return copy.command.skillMissing(name)
        const enabled = entry.enabled !== false
        return [
          `${String(entry.name ?? '')} · ${enabled ? copy.command.skillEnabled : copy.command.skillDisabled}`,
          String(entry.description ?? ''),
          '',
          String(entry.body ?? ''),
        ].join('\n')
      }
      if (action === 'enable' || action === 'disable') {
        if (!entries.some((item) => String(item.name ?? '') === name)) {
          return copy.command.skillMissing(name)
        }
        const enabled = action === 'enable'
        const result = (await loop.call('setSkillEnabled', { name, enabled })) as {
          updated?: unknown
        }
        if (result.updated !== true) return copy.command.skillMissing(name)
        return copy.command.skillUpdated(name, enabled)
      }
      return copy.command.skillUsage
    }

    case '/hooks': {
      const action = rest.split(/\s+/)[0] ?? ''
      const id = rest.slice(action.length).trim()
      const info = (await loop.call('hooks', {})) as {
        entries?: unknown
        warnings?: unknown
      } | null
      const entries = Array.isArray(info?.entries)
        ? (info.entries as Array<{
            id?: unknown
            event?: unknown
            matcher?: unknown
            command?: unknown
            enabled?: unknown
          }>)
        : []
      const warnings = Array.isArray(info?.warnings)
        ? info.warnings.filter((value): value is string => typeof value === 'string')
        : []
      if (rest.length === 0 || action === 'list') {
        if (entries.length === 0 && warnings.length === 0) return copy.command.noHooks
        const lines = [
          copy.command.hooksTitle,
          ...entries.map((entry) => {
            const enabled = entry.enabled !== false
            const matcher =
              typeof entry.matcher === 'string' && entry.matcher.length > 0
                ? ` [${entry.matcher}]`
                : ''
            return `  ${String(entry.id ?? '')} ${enabled ? '✓' : '✗'} ${String(entry.event ?? '')}${matcher}  ${String(entry.command ?? '')}  (${enabled ? copy.command.hookEnabled : copy.command.hookDisabled})`
          }),
        ]
        if (warnings.length > 0) {
          lines.push('', copy.command.hooksWarning(warnings.join(copy.common.clause)))
        }
        return lines.join('\n')
      }
      if (action === 'show') {
        const entry = entries.find((item) => String(item.id ?? '') === id)
        if (entry === undefined) return copy.command.hookMissing(id)
        return copy.command.hookDetail(
          String(entry.event ?? ''),
          typeof entry.matcher === 'string' ? entry.matcher : '',
          String(entry.command ?? ''),
          entry.enabled !== false,
        )
      }
      if (action === 'enable' || action === 'disable') {
        if (id.length === 0) return copy.command.hookUsage
        if (!entries.some((item) => String(item.id ?? '') === id)) {
          return copy.command.hookMissing(id)
        }
        const enabled = action === 'enable'
        const result = (await loop.call('setHookEnabled', { id, enabled })) as {
          updated?: unknown
        }
        if (result.updated !== true) return copy.command.hookMissing(id)
        return copy.command.hookUpdated(id, enabled)
      }
      return copy.command.hookUsage
    }

    case '/agents': {
      const ac = agentCopy(copy.language)
      const action = rest.split(/\s+/)[0] ?? 'list'
      const remainder = rest.slice(action.length).trim()
      const service = subagent
      if (action === 'list' || rest.length === 0) {
        if (service === undefined) return ac.none
        const agents = (await service.call('agents', {})) as Array<{
          id?: unknown
          name?: unknown
          status?: unknown
          steps?: unknown
          task?: unknown
        }>
        if (!Array.isArray(agents) || agents.length === 0) return ac.none
        return [
          ac.title,
          ...agents.map((agent, index) =>
            ac.entry(
              index + 1,
              String(agent.id ?? ''),
              String(agent.name ?? ''),
              String(agent.status ?? ''),
              Number(agent.steps ?? 0),
              String(agent.task ?? ''),
            ),
          ),
        ].join('\n')
      }
      if (action === 'cancel') {
        if (remainder.length === 0) return ac.cancelUsage
        if (service === undefined) return ac.cancelFailed('subagent plugin is not available')
        try {
          const result = (await service.call('cancelAgent', { id: remainder })) as {
            cancelled?: unknown
          }
          const count = Number(result?.cancelled ?? 0)
          return count > 0
            ? ac.cancelled(count)
            : remainder === 'all'
              ? ac.cancelled(0)
              : ac.alreadyEnded(remainder)
        } catch (error) {
          return ac.cancelFailed(messageOf(error))
        }
      }
      return ac.cancelUsage
    }

    case '/attach':
      return attachmentUsage(copy.language)

    case '/detach':
      return attachmentDetachUsage(copy.language)

    case '/tasks':
      return executeCommand('/job list', ask, confirmDanger, copy)

    case '/copy': {
      const answer = lastAnswer.trim()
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

    case '/export': {
      const records = (await loop.call('history', {})) as SessionRecord[]
      const exportPlan = planExport(rest, { home: xationHome(), cwd: currentWorkspacePath() })
      if (exportPlan.explicit && exportPlan.exists && !exportPlan.force) {
        return copy.command.exportExists(exportPlan.target)
      }
      try {
        writeExport(exportPlan.target, formatSessionExport(records))
        return copy.command.exported(records.length, exportPlan.target)
      } catch (error) {
        return messageOf(error)
      }
    }

    case '/diff': {
      try {
        const output = collectGitDiff(currentWorkspacePath(), {
          statOnly: rest.trim() === '--stat',
        })
        if (!output.hasChanges) return copy.common.noChanges
        return [output.status, output.stat, output.patch]
          .filter((part) => part.length > 0)
          .join('\n\n')
      } catch (error) {
        return copy.command.gitDiffFailed(messageOf(error))
      }
    }

    case '/models':
    case '/model': {
      try {
        const sessionOutput = await runSessionModelCommand(rest, copy)
        if (sessionOutput !== null) return sessionOutput
      } catch (error) {
        return messageOf(error)
      }
      const current =
        activeProfile.baseUrl.length > 0 && activeProfile.model.length > 0
          ? profileLabel(activeProfile)
          : modelName.length > 0
            ? modelName
            : copy.common.unknown
      if (rest.length === 0) {
        return copy.command.currentModel(current)
      }
      if (rest === 'protocol') {
        return copy.command.currentProtocol(activeProfile.protocol)
      }

      try {
        if (hasModelEnvOverride()) return copy.view.modelPinned

        if (rest.startsWith('protocol ')) {
          const value = rest.slice('protocol'.length).trim()
          const protocol = normalizeModelProtocol(value)
          if (protocol === null) return copy.command.protocolUnknown(value)
          if (activeProfile.baseUrl.length === 0 || activeProfile.model.length === 0) {
            return copy.command.modelNotConfigured
          }
          const next = createModelProfile({
            ...activeProfile,
            protocol,
            verified: false,
          })
          if (next === null) return copy.command.modelNotConfigured
          await saveAndActivateModelProfile(next, copy)
          return copy.command.protocolSet(protocol)
        }

        const resolution = resolveModelQuery(knownModelProfiles(), rest)
        if (resolution.kind === 'profile') {
          await activateModelProfile(resolution.profile, copy)
          return copy.command.modelSet(profileLabel(resolution.profile))
        }
        if (resolution.kind === 'provider') {
          return resolution.group.profiles.map(profileLabel).join('\n')
        }
        if (resolution.kind === 'ambiguous') {
          return resolution.profiles.map(profileLabel).join('\n')
        }

        if (activeProfile.baseUrl.length === 0 || activeProfile.provider.length === 0) {
          return copy.command.modelNotConfigured
        }
        const next = createModelProfile({
          ...activeProfile,
          model: rest,
          verified: false,
        })
        if (next === null) return copy.command.modelNotConfigured
        await saveAndActivateModelProfile(next, copy)
        return copy.command.modelSet(profileLabel(next))
      } catch (error) {
        return copy.view.modelSwitchFailed(messageOf(error))
      }
    }

    case '/usage':
      return copy.command.usageInteractiveOnly

    case '/context': {
      let window = 0
      try {
        const info = (await model.call('describe', {})) as { contextWindow?: unknown } | null
        if (info !== null && typeof info.contextWindow === 'number') {
          window = Math.max(0, Math.floor(info.contextWindow))
        }
      } catch {
        // 旧模型插件没有 describe；只报累计用量
      }
      const total = sessionInput + sessionOutput
      return window > 0
        ? copy.command.contextWithWindow(sessionInput, sessionOutput, total, window)
        : copy.command.contextWithoutWindow(sessionInput, sessionOutput, total)
    }

    case '/outline': {
      const action = rest.split(/\s+/)[0] ?? 'list'
      const remainder = rest.slice(action.length).trim()
      const plans = listPlans()

      if (rest.length === 0 || action === 'list') {
        if (plans.length === 0) return copy.command.outlineNoPlans
        return plans
          .map((entry) => `${new Date(entry.at).toISOString()}  ${entry.name}`)
          .join('\n')
      }

      if (action === 'show') {
        if (remainder.length === 0) return copy.command.outlineShowUsage
        return readPlan(remainder, undefined, copy.language) ?? copy.command.outlineNoPlan(remainder)
      }

      if (action === 'save') {
        const name = remainder.split(/\s+/)[0] ?? ''
        if (name.length === 0) return copy.command.outlineSaveUsage
        const inline = remainder.slice(name.length).trim()
        const content = inline.length > 0 ? inline : lastAnswer
        if (content.length === 0) return copy.command.outlineNoAnswer
        savePlan(name, content, undefined, copy.language)
        return copy.command.outlineSaved(name)
      }

      if (action === 'delete') {
        if (remainder.length === 0) return copy.command.outlineDeleteUsage
        return deletePlan(remainder, undefined, copy.language)
          ? copy.command.outlineDeleted(remainder)
          : copy.command.outlineNoPlan(remainder)
      }

      return copy.command.outlineUnknown(action)
    }

    case '/cost': {
      const cost = formatUsd(costOf(sessionInput, sessionOutput, prices))
      const configured = prices.inputPerMillion > 0 || prices.outputPerMillion > 0
      return [
        copy.command.costUsage(sessionInput, sessionOutput),
        copy.command.costPrice(prices.inputPerMillion, prices.outputPerMillion),
        configured
          ? copy.command.costEstimate(cost)
          : copy.command.costUnconfigured,
      ].join('\n')
    }

    case '/market': {
      const action = rest.split(/\s+/)[0] ?? 'list'
      const remainder = rest.slice(action.length).trim()

      if (rest.length === 0 || action === 'list') {
        const installed = listInstalled()
        return installed.length === 0
          ? copy.command.marketNone
          : installed.map((plugin) => `${plugin.name}@${plugin.version}`).join('\n')
      }

      if (action === 'install') {
        const trust = /\s--trust$/.test(remainder)
        const source = remainder.replace(/\s--trust$/, '').trim()
        if (source.length === 0) return copy.command.marketInstallUsage
        const remote = /^(https?:\/\/|git@|ssh:\/\/)/.test(source)
        const result = remote
          ? installGit(source, trust, undefined, undefined, copy.language)
          : installLocal(source, trust, undefined, undefined, copy.language)
        try {
          await host.call('load', { name: result.name })
          return copy.command.marketInstalled(result.name)
        } catch (error) {
          return copy.command.marketInstalledLoadFailed(
            result.name,
            messageOf(error),
          )
        }
      }

      if (action === 'reload') {
        const name = remainder.trim()
        if (name.length === 0) return copy.command.marketReloadUsage
        const dependents = await marketDependents(name)
        try {
          await host.call('reload', { name })
          return dependents.length === 0
            ? copy.command.marketReloaded(name)
            : copy.command.marketReloadedDependents(name, dependents.length)
        } catch (error) {
          return copy.command.marketReloadFailed(name, messageOf(error))
        }
      }

      if (action === 'remove') {
        const force = /\s--force$/.test(remainder)
        const stripped = remainder.replace(/\s--force$/, '')
        const trust = /\s--trust$/.test(stripped)
        const name = stripped.replace(/\s--trust$/, '').trim()
        if (name.length === 0) return copy.command.marketRemoveUsage
        if (!trust) {
          return copy.command.marketRemoveTrust
        }

        const dependents = await marketDependents(name)
        let confirmed = force
        if (dependents.length > 0 && !force) {
          if (confirmDanger === undefined) {
            return copy.command.marketRemoveBlocked(
              name,
              describeDependents(dependents, copy),
            )
          }
          const lines = [
            copy.command.marketRemoveInUse(name),
            ...dependentLines(dependents, copy),
            '',
            copy.command.marketRemoveWarning,
            '',
            copy.market.dangerAccept,
          ]
          confirmed = await confirmDanger(
            copy.command.marketDangerTitle,
            lines,
            copy.command.marketRemoveAction(name),
          )
          if (!confirmed) return copy.command.marketRemoveCancelled
        }

        try {
          await host.call('unload', { name, force: confirmed })
        } catch (error) {
          const message = messageOf(error)
          if (!message.includes('没有在运行')) {
            return copy.command.marketRemoveFailed(name, message)
          }
        }

        return removePlugin(name, trust, undefined, copy.language)
          ? copy.command.marketRemoved(name)
          : copy.command.marketRemovedRunning(name)
      }

      return copy.command.marketUnknown(action)
    }

    case '/job': {
      const action = rest.split(/\s+/)[0] ?? 'list'
      const remainder = rest.slice(action.length).trim()

      if (rest.length === 0 || action === 'list') {
        const running = (await jobs.call('list', {})) as Array<{
          id: string
          command: string
          status: string
        }>
        return running.length === 0
          ? copy.command.jobNone
          : running.map((job) => `${job.id}  ${job.status}  ${job.command}`).join('\n')
      }

      if (action === 'start') {
        if (remainder.length === 0) return copy.command.jobStartUsage
        const started = (await jobs.call('start', { command: remainder })) as { id: string }
        return copy.command.jobStarted(started.id)
      }

      if (action === 'logs') {
        if (remainder.length === 0) return copy.command.jobLogsUsage
        const output = (await jobs.call('logs', { id: remainder })) as {
          stdout: string
          stderr: string
        }
        return [
          `stdout${copy.common.labelSeparator}\n${output.stdout || copy.common.empty}`,
          `stderr${copy.common.labelSeparator}\n${output.stderr || copy.common.empty}`,
        ].join('\n')
      }

      if (action === 'stop') {
        if (remainder.length === 0) return copy.command.jobStopUsage
        return (await jobs.call('stop', { id: remainder }))
          ? copy.command.jobStopped(remainder)
          : copy.command.jobAlreadyEnded(remainder)
      }

      return copy.command.jobUnknown(action)
    }

    case '/trust': {
      if (rest.trim() === 'add') {
        if (isTrusted(process.cwd())) return copy.command.trustGranted(process.cwd())
        trustDirectory(process.cwd())
        return copy.command.trustGrantedReload(process.cwd())
      }
      return isTrusted(process.cwd())
        ? copy.command.trustStatus(process.cwd(), trustPath())
        : copy.command.trustNotGranted(process.cwd())
    }

    case '/transcript':
      return copy.command.transcriptInteractiveOnly

    case '/permissions': {
      const info = (await policy.call('permissions', {})) as {
        rules: { allow: string[]; ask: string[]; deny: string[] }
        warnings: string[]
      }
      const lines = [
        `allow${copy.common.labelSeparator}${info.rules.allow.join(', ') || copy.command.permissionsEmpty}`,
        `ask${copy.common.labelSeparator}${info.rules.ask.join(', ') || copy.command.permissionsEmpty}`,
        `deny${copy.common.labelSeparator}${info.rules.deny.join(', ') || copy.command.permissionsEmpty}`,
      ]
      if (info.warnings.length > 0) {
        lines.push(
          copy.command.permissionsWarnings(info.warnings.join(copy.common.clause)),
        )
      }
      return lines.join('\n')
    }

    case '/ls':
      return runTool('list', { path: rest.length > 0 ? rest : '.' })

    case '/read':
      if (rest.length === 0) return copy.command.readUsage
      return runTool('read', { path: rest })

    case '/write': {
      const space = rest.indexOf(' ')
      if (space === -1) return copy.command.writeUsage

      const target = rest.slice(0, space)
      const content = rest.slice(space + 1)
      const verdict = await decide('write', 'edit')

      if (verdict.decision === 'deny') return copy.command.denied(verdict.reason)

      if (verdict.decision === 'ask') {
        const previous = await readPrevious(target)
        const approved = await ask(verdict.reason, {
          title: copy.command.writeTitle(target),
          lines: previewDiff(previous, content, copy),
        })
        if (!approved) return copy.common.cancelled
        await policy.call('allowForSession', { name: 'write' })
      }

      return runTool('write', { path: target, content })
    }

    default:
      return null
  }
}

if (process.stdin.isTTY) {
  runInteractive()
} else {
  await runPipe()
}

function runInteractive(): void {
  const loaded = loadTuiConfig()
  let tuiConfig = loaded.config
  const warning = loaded.warning
  const copy = () => terminalCopy(tuiConfig.language)
  const cancels = (key: Key, force = false): boolean =>
    force || isCancelKey(tuiConfig.bindings, key)
  let customColors: Partial<ThemeColors> | null = null
  let themeLayout: LayoutTheme | null = null
  let themeWarning: string | null = null
  const bundled = loadResolvedTheme(DEFAULT_TUI_CONFIG.theme, '', tuiConfig.language)
  const baseColors: ThemeColors = {
    ...CLAUDE_COLORS,
    ...(bundled.colors ?? {}),
  }

  function colors(): ThemeColors {
    return {
      ...baseColors,
      ...(customColors ?? {}),
    }
  }

  function refreshTheme(): void {
    const theme = loadResolvedTheme(tuiConfig.theme, tuiConfig.themeFile, tuiConfig.language)
    customColors = theme.colors
    themeLayout = theme.layout
    themeWarning = theme.warning
  }

  refreshTheme()

  let state = applyEvent(initialState(readMode()), {
    type: 'status',
    status: { mode, model: modelName },
  })
  state = applyEvent(state, { type: 'cwd', text: process.cwd() })
  state = applyEvent(state, { type: 'plugins', plugins: startPlugins })
  state = applyEvent(state, { type: 'effort', effort })
  const startupWarning = [warning, themeWarning]
    .filter((value) => value !== null)
    .join(copy().common.clause)
  if (startupWarning.length > 0) {
    state = applyEvent(state, { type: 'system', text: startupWarning })
  }
  if (planModeActive) {
    workflow.begin()
  }

  let editor = createEditor(loadHistory())
  let active: AbortController | null = null
  const attachments = new AttachmentSession()
  let retryImages: LoadedImage[] = []
  let approval: ((approved: boolean) => void) | null = null
  let modalClose = false
  let settingsOpen = false
  let settingsIndex = 0
  let settingsFocus: PanelFocus = 'tabs'
  let settingsFocusBeforeSearch: 'tabs' | 'content' = 'tabs'
  let settingsSearch = ''
  let settingsValues: Record<string, string> = {}
  let settingsSchema: SettingItem[] = []
  let settingsEdit: { readonly key: string; readonly input: InlineInput } | null = null
  let statusOpen = false
  let statusIndex = 0
  let infoFocus: PanelFocus = 'tabs'
  let infoFocusBeforeSearch: 'tabs' | 'content' = 'tabs'
  let infoSearch = ''
  let panelScrollBefore = 0
  let statusTexts: string[] = []
  let pluginsOpen = false
  let pluginsIndex = 0
  let pluginsTexts: string[] = []
  let mcpOpen = false
  let mcpIndex = 0
  let mcpTexts: string[] = []
  let contextOpen = false
  let contextIndex = 0
  let contextTexts: string[] = []
  const usage = createUsagePanel(
    runtime.client('usage-calendar'),
    set,
    () => createTheme(colorEnabled(), colors()),
    () => tuiConfig.panelHeight,
    () => tuiConfig.language,
  )
  let settingsTab = 0
  let sessionsOpen = false
  let sessionIndex = 0
  let sessionChoices: SessionSummary[] = []
  let sessionVisible: SessionSummary[] = []
  let sessionSearch = ''
  let sessionSearchActive = false
  let providerOpen = false
  let providerIndex = 0
  let choosingModel = false
  let modelFilter = ''
  let modelChoices: ModelProfile[] = []
  let modelScope: ProviderGroup | null = null
  let providerChoices: ProviderChoice[] = []
  let actionMenu: PendingActionMenu | null = null
  let actionMenuIndex = 0
  let confirmingModelDelete: ModelProfile | null = null
  let providerMessage = ''
  let deletingSelection = false
  let pickerScroll = 0
  let rewindOpen = false
  let rewindIndex = 0
  let rewindChoices: Array<{ readonly index: number; readonly record: SessionRecord }> = []
  let rewindTarget: { readonly index: number; readonly record: SessionRecord } | null = null
  let rewindActionOpen = false
  let rewindActionIndex = 0
  let storageOpen = false
  let storageIndex = 0
  let storageChoices: string[] = []
  let storageAction: StorageAction | null = null
  let askData: {
    readonly id: string
    readonly question: string
    readonly options: readonly string[]
    readonly values?: readonly string[]
    readonly allowInput: boolean
    readonly secret: boolean
    readonly keepInput: boolean
  } | null = null
  let askEditor = createInlineInput()
  let askIndex = 0
  let localAskResolve: ((value: string | null) => void) | null = null
  let recapTimer: ReturnType<typeof setTimeout> | null = null
  let dangerApproval: {
    readonly title: string
    readonly lines: readonly string[]
    readonly action: string
    readonly resolve: (approved: boolean) => void
    presses: number
  } | null = null

  let retryText: string | null = null
  let setupPresets: Preset[] = []
  let setupProtocol = DEFAULT_MODEL_PROTOCOL
  let originalEndpoint = ''
  let editingProvider: ProviderGroup | null = null
  let setupFieldsMeta: SetupField[] = []
  let setupValues: Record<string, string> = {}
  let setupPresetIndex = 0
  let setupFieldIndex = 0
  let setupPhase: 'provider' | 'credentials' | 'testing' | 'review' = 'provider'
  let discovery: AbortController | null = null
  let pendingProvider: Provider | null = null
  let savingProvider = false
  let fromPresets = false
  let catalogMessage = ''
  let modelSwitch: Promise<boolean> | null = null
  let setupMessage: string | null = null
  let trustIndex = 0
  let scrollbarDrag: {
    readonly target: ScrollbarTarget
    readonly grabOffset: number
  } | null = null
  let pendingKeyInput = ''
  let keyFlushTimer: ReturnType<typeof setTimeout> | null = null
  let compactionTimer: ReturnType<typeof setTimeout> | null = null

  const terminal = {
    write: (text: string): void => {
      process.stdout.write(text)
    },
    get columns(): number {
      return process.stdout.columns ?? 80
    },
    get rows(): number {
      return process.stdout.rows ?? 24
    },
  }

  const renderer: Renderer = createRenderer(terminal, {
    color: colorEnabled(),
    colors: colors(),
    themeLayout: themeLayout ?? DEFAULT_THEME_LAYOUT,
    layout: {
      spacing: tuiConfig.spacing === 'comfortable' ? 1 : 0,
      banner: tuiConfig.banner === 'on',
      prompt: tuiConfig.prompt,
      workingFormat: tuiConfig.workingFormat,
      suggestionWidth: tuiConfig.suggestionWidth,
      suggestionLimit: tuiConfig.suggestionLimit,
      panelHeight: tuiConfig.panelHeight,
      scrollbar: tuiConfig.scrollbar,
      mouse: true,
      language: tuiConfig.language,
    },
  })

  let terminalRestored = false
  const restoreTerminal = (): void => {
    if (terminalRestored) return
    terminalRestored = true
    if (process.stdin.isTTY) process.stdin.setRawMode(false)
    renderer.close()
  }
  const failTerminal = (reason: unknown): void => {
    const error = reason instanceof Error ? reason : new Error(String(reason))
    process.stderr.write(`${error.stack ?? error.message}\n`)
    const message = error.message.replace(/\p{Cc}/gu, ' ')
    process.stdout.write(
      `${copy().common.crashNotice(message, path.join(xationHome(), 'logs', 'kernel.log'))}\n`,
    )
    process.exit(1)
  }
  installTerminalGuard(process, restoreTerminal, failTerminal)

  const uiHub = runtime.has('ui')
    ? startUiContributions(runtime.client('ui'), renderer, (message) => {
        process.stderr.write(`UI contributions unavailable: ${message}\n`)
      })
    : null

  function applyTuiConfig(patch: Partial<TuiConfig>): void {
    tuiConfig = saveTuiConfig(patch)
    refreshTheme()
    renderer.update({
      colors: colors(),
      themeLayout: themeLayout ?? DEFAULT_THEME_LAYOUT,
      layout: {
        spacing: tuiConfig.spacing === 'comfortable' ? 1 : 0,
        banner: tuiConfig.banner === 'on',
        prompt: tuiConfig.prompt,
        workingFormat: tuiConfig.workingFormat,
        suggestionWidth: tuiConfig.suggestionWidth,
        suggestionLimit: tuiConfig.suggestionLimit,
        panelHeight: tuiConfig.panelHeight,
        scrollbar: tuiConfig.scrollbar,
        mouse: true,
        language: tuiConfig.language,
      },
    })
  }

  const wheel = createWheelScroll(scroll => {
    if (state.transcript) set({ type: 'transcript.scroll', scroll })
    else if (state.mode === 'fullscreen' && !state.modal && !state.setup && !state.ask) set({ type: 'scroll', scroll })
  })

  function set(event: ViewEvent): void {
    if (event.type === 'history' || event.type === 'mode' || event.type === 'transcript' ||
        event.type === 'modal' || event.type === 'setup' || event.type === 'ask') wheel.close()
    if (
      state.mode === 'fullscreen' &&
      state.scroll > 0 &&
      (event.type === 'assistant.delta' || event.type === 'user' || event.type === 'tool')
    ) {
      state = applyEvent(state, { type: 'unread', unread: state.unread + 1 })
    }

    if (event.type === 'scroll' && event.scroll === 0) {
      state = applyEvent(state, { type: 'unread', unread: 0 })
    }

    state = applyEvent(state, event)
    renderer.render(state)
  }

  function scrollTo(scroll: number): void {
    const modal = state.modal
    if (modal !== null && modal.ensureVisible !== undefined) {
      const { ensureVisible, ...rest } = modal
      if (ensureVisible !== undefined) state = applyEvent(state, { type: 'modal', modal: rest })
    }
    set({ type: 'scroll', scroll })
  }

  function setError(text: string): void {
    set({ type: 'system', text, tone: 'error' })
  }

  function showCompaction(compaction: ViewCompaction | null): void {
    if (compactionTimer !== null) clearTimeout(compactionTimer)
    compactionTimer = null
    set({ type: 'compaction', compaction })
    if (compaction === null || compaction.phase === 'running') return
    compactionTimer = setTimeout(() => showCompaction(null), compaction.phase === 'failed' ? 5000 : 1600)
  }

  let animationFrame = 0
  const animationTimer = setInterval(() => {
    if (state.setup !== null) return
    const compacting = state.compaction?.phase === 'running'
    const contextDanger = state.contextPct !== null && state.contextPct >= state.contextDangerAt
    if (!compacting && (!colorEnabled() ||
      (active === null && !effortHasSplash(effort) && !contextDanger))) return
    animationFrame = (animationFrame + 1) % 100_000
    set({ type: 'animation.frame', frame: animationFrame })
  }, 200)

  async function refreshPlugins(): Promise<void> {
    try {
      set({ type: 'plugins', plugins: await pluginLines() })
    } catch {
      // 状态刷新失败不影响对话
    }
  }

  function shutdown(): never {
    clearInterval(animationTimer)
    wheel.close()
    cancelIdleRecap()
    if (keyFlushTimer !== null) clearTimeout(keyFlushTimer)
    if (compactionTimer !== null) clearTimeout(compactionTimer)
    restoreTerminal()
    runtime.close()
    process.exit(0)
  }

  function askApproval(reason: string, modal: ViewModal): Promise<boolean> {
    set({ type: 'scroll', scroll: 0 })
    set({
      type: 'modal',
      modal: {
        ...modal,
        lines: [...modal.lines, '', copy().common.pressY(reason)],
        pinned: 1,
        reserve: 1,
        dismissible: true,
      },
    })
    return new Promise((resolve) => {
      approval = resolve
    })
  }

  function formatWorked(worked: SessionWorked): string {
    return fillTemplate(tuiConfig.workedFormat, {
      duration: worked.durationMs < 1000 ? `${worked.durationMs}ms` : formatDuration(worked.durationMs),
      tokens: formatTokens(worked.tokens),
    })
  }

  async function runTurn(
    text: string,
    displayText = text,
    images: readonly LoadedImage[] = [],
  ): Promise<void> {
    if (state.compaction !== null) showCompaction(null)
    let step = 0
    let answerId = `a-${Date.now()}`
    let thinkingId = `t-${answerId}`
    const started = Date.now()
    lastAnswer = ''
    let tokens = 0
    let reported = 0
    let failed = false
    let answerText = ''
    const worked: { value: SessionWorked | null } = { value: null }
    const interrupted: { value: SessionWorked | null } = { value: null }

    const shownText =
      images.length > 0 && displayText === text
        ? `${text}  [${attachmentCount(tuiConfig.language, images.length)}]`
        : displayText
    set({ type: 'user', text: shownText })
    if (tuiConfig.scrollOnSend === 'on') {
      set({ type: 'scroll', scroll: 0 })
      renderer.scrollToBottom()
    }
    set({ type: 'status', status: { elapsedMs: 0, tokens: 0 } })
    set({ type: 'busy', busy: true })

    const controller = new AbortController()
    active = controller

    const ticker = setInterval(() => {
      set({ type: 'status', status: { elapsedMs: Date.now() - started, tokens } })
    }, 1000)

    try {
      const stored = (await settings.call('all', {})) as Record<string, string>
      const autocompactMode = stored['autocompact.mode']
      const autocompact =
        autocompactMode === undefined
          ? null
          : {
              mode: autocompactMode,
              percent: stored['autocompact.percent'] ?? '',
              tokens: stored['autocompact.tokens'] ?? '',
            }

      await turn(
        text,
        effort,
        (chunk) => {
          tokens += estimateTokens(chunk)
          answerText += chunk
          lastAnswer = answerText
          set({ type: 'assistant.delta', id: answerId, text: chunk })
        },
        (chunk) => set({ type: 'thinking.delta', id: thinkingId, text: chunk }),
        (usage) => {
          sessionInput += usage.inputTokens
          sessionOutput += usage.outputTokens
          reported += usage.inputTokens + usage.outputTokens
          set({
            type: 'context.threshold',
            compactionPct: compactionLinePercent(autocompact, usage.contextWindow),
          })
          set(usage)
          if (reported > 0) {
            tokens = reported
            set({ type: 'status', status: { tokens: reported } })
          }
        },
        (name, output, question) => {
          set({
            type: 'tool',
            title: name,
            text:
              name === 'ask' && question !== undefined
                ? copy().ask.record(question, output)
                : output,
          })
          set({ type: 'assistant.end', id: answerId })
          set({ type: 'thinking.end', id: thinkingId })
          step += 1
          answerId = `a-${Date.now()}-${step}`
          thinkingId = `t-${answerId}`
          answerText = ''
          lastAnswer = ''
        },
        (agent) => {
          if (agent.phase === 'start') {
            set({
              type: 'agent.start',
              id: agent.id,
              title: agent.name,
              text: agent.task ?? '',
            })
            return
          }
          if (agent.phase === 'delta') {
            set({
              type: 'agent.delta',
              id: agent.id,
              text: (agent.text ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, ''),
            })
            return
          }
          if (agent.phase === 'tool') {
            set({
              type: 'agent.tool',
              id: agent.id,
              tool: agent.tool ?? '',
              text: (agent.output ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, ''),
            })
            return
          }
          set({
            type: 'agent.end',
            id: agent.id,
            status:
              agent.status === 'cancelled' || agent.status === 'failed'
                ? agent.status
                : 'done',
          })
        },
        (ask) => openAsk(ask),
        (approval) => openApproval(approval),
        (value) => {
          worked.value = value
        },
        (value) => {
          interrupted.value = value
        },
        showCompaction,
        autocompact,
        copy(),
        controller.signal,
        images.map((entry) => entry.image),
      )
      set({ type: 'assistant.end', id: answerId })
      set({ type: 'thinking.end', id: thinkingId })

      if (planModeActive && !/^\/goal(?:\s|$)/.test(text)) {
        const pc = workflowCopy(tuiConfig.language)
        const savedName = workflow.complete(lastAnswer, tuiConfig.language)
        if (savedName !== null) set({ type: 'system', text: pc.saved(savedName) })
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        failed = true
        const message = messageOf(error)

        if (needsConfig(message)) {
          retryImages = [...images]
          await beginSetup(text)
          return
        }

        setError(copy().view.failed(message))
      }
      // 用户中断不是失败；结束节点在 finally 统一补上
    } finally {
      clearInterval(ticker)
      if (state.compaction?.phase === 'running') {
        showCompaction({ phase: controller.signal.aborted ? 'interrupted' : 'failed' })
      }
      if (askData !== null) closeAsk()
      active = null
      set({ type: 'status', status: { elapsedMs: 0, tokens: 0 } })
      set({ type: 'busy', busy: false })
      if (state.setup === null && !failed) scheduleIdleRecap()
      if (tuiConfig.notify === 'on') process.stdout.write('\x07')
      const completedWork = worked.value
      if (!failed && completedWork !== null && !controller.signal.aborted && interrupted.value === null) {
        set({ type: 'worked', text: formatWorked({ ...completedWork, tokens: reported || completedWork.tokens }) })
      } else if (!failed) {
        const interruptedWork =
          interrupted.value ??
          (controller.signal.aborted
            ? { durationMs: Math.max(0, Date.now() - started), tokens }
            : null)
        if (interruptedWork !== null) {
          set({
            type: 'interrupted',
            text: interruptSummary(interruptedWork.durationMs, reported || interruptedWork.tokens),
          })
        }
      }
      void refreshPlugins()
    }
  }

  function setupView(): ViewSetup {
    return {
      phase: setupPhase,
      ...(editingProvider ? { editingProvider: editingProvider.name } : {}),
      presets: setupPresets.map((preset) => ({ id: preset.id, label: preset.label })),
      presetIndex: setupPresetIndex,
      fields: setupFieldsMeta.map((field) => ({
        key: field.key,
        label: field.label,
        value: setupValues[field.key] ?? '',
        secret: field.secret === true,
      })),
      fieldIndex: setupFieldIndex,
      message: setupMessage,
    }
  }

  function publishSetup(): void {
    set({ type: 'setup', setup: setupView() })
  }

  function loadSetupField(): void {
    const field = setupFieldsMeta[setupFieldIndex]
    const value = field === undefined ? '' : setupValues[field.key] ?? ''
    editor = { ...createEditor(), text: value, cursor: value.length }
    set({ type: 'input', text: value })
    set({ type: 'cursor', cursor: value.length })
  }

  async function beginSetup(retryAfter: string | null = null): Promise<void> {
    retryText = retryAfter
    try {
      const presets = (await setup.call('presets', {
        language: tuiConfig.language,
      })) as Preset[]
      setupPresets = Array.isArray(presets) && presets.length > 0 ? presets : [
        { id: 'custom', label: copy().setup.custom, baseUrl: '', model: '' },
      ]
    } catch {
      // 老版本引导没有预设；退回自定义输入
      setupPresets = [{ id: 'custom', label: copy().setup.custom, baseUrl: '', model: '' }]
    }

    setupPresetIndex = 0
    setupPhase = 'provider'
    setupMessage = null
    resetProviderEditor()
    publishSetup()
  }

  function resetProviderEditor(): void {
    editor = createEditor(editor.history)
    set({ type: 'input', text: '' })
    set({ type: 'cursor', cursor: 0 })
  }

  function exitProviderForm(): void {
    discovery?.abort()
    discovery = null
    pendingProvider = null
    editingProvider = null
    setupValues = {}
    resetProviderEditor()
    set({ type: 'setup', setup: null })
  }

  function backSetup(): void {
    if (savingProvider) return
    if (setupPhase === 'testing' || setupPhase === 'review') {
      discovery?.abort()
      discovery = null
      pendingProvider = null
      setupPhase = 'credentials'
      setupMessage = null
      publishSetup()
      loadSetupField()
      return
    }
    if (setupPhase === 'credentials' && fromPresets) {
      resetProviderEditor()
      setupValues = {}
      setupPhase = 'provider'
      setupMessage = null
      publishSetup()
      return
    }
    retryText = null
    retryImages = []
    exitProviderForm()
  }

  function choosePreset(): void {
    const preset = setupPresets[setupPresetIndex]
    openProviderForm(preset && preset.id !== 'custom' ? preset.label : '', preset?.baseUrl ?? '', '', preset?.protocol, true)
  }

  function openProviderForm(name: string, url: string, key: string, protocol?: string, presets = false, original: ProviderGroup | null = null): void {
    fromPresets = presets
    editingProvider = original
    const labels = copy().picker
    setupFieldsMeta = [
      { key: 'name', label: labels.providerName },
      { key: 'url', label: labels.apiAddress },
      { key: 'key', label: labels.apiKey, secret: true },
    ]
    originalEndpoint = url.replace(/\/+$/, '')
    setupProtocol = normalizeModelProtocol(protocol) ?? DEFAULT_MODEL_PROTOCOL
    setupValues = { name, url, key }
    setupFieldIndex = name ? (url ? 2 : 1) : 0
    setupPhase = 'credentials'
    setupMessage = null
    publishSetup()
    loadSetupField()
  }

  function focusProviderField(index: number): void {
    setupFieldIndex = index
    resetProviderEditor()
    publishSetup()
    loadSetupField()
  }

  function editProviderField(key: Key): void {
    if (key.type === 'up' || key.type === 'down' || (key.type === 'ctrl' && key.key === 'i')) {
      focusProviderField(moveSelect(setupFieldIndex, key.type === 'up' ? -1 : 1, setupFieldsMeta.length))
      return
    }
    if (key.type === 'enter') {
      void previewProvider()
      return
    }
    const field = setupFieldsMeta[setupFieldIndex]
    if (!field) return
    if (key.type === 'text' && /\p{Cc}/u.test(key.text)) return
    editor = key.type === 'ctrl' && key.key === 'u' ? createEditor() : applyKey(editor, key).editor
    if (field.key === 'url' && originalEndpoint && editor.text.replace(/\/+$/, '') !== originalEndpoint) {
      setupValues['key'] = ''
      originalEndpoint = ''
    }
    setupValues[field.key] = editor.text
    set({ type: 'input', text: editor.text })
    set({ type: 'cursor', cursor: editor.cursor })
  }

  async function previewProvider(): Promise<void> {
    const baseUrl = (setupValues['url'] ?? '').trim().replace(/\/+$/, '')
    const name = (setupValues['name'] ?? '').trim()
    const apiKey = (setupValues['key'] ?? '').trim()
    if (!name || !validEndpoint(baseUrl)) {
      setupMessage = !name ? copy().setup.fieldRequired(copy().picker.providerName) : copy().picker.invalidAddress
      focusProviderField(!name ? 0 : 1)
      return
    }
    if (knownProviders().some(group => sameProvider(group, { name, baseUrl }) &&
        (!editingProvider || !sameProvider(group, editingProvider)))) {
      setupMessage = copy().picker.duplicateProvider
      focusProviderField(0)
      return
    }
    const controller = new AbortController()
    discovery = controller
    setupPhase = 'testing'
    setupMessage = null
    resetProviderEditor()
    publishSetup()
    try {
      const found = await discoverModels(baseUrl, apiKey, controller.signal)
      if (controller.signal.aborted) return
      pendingProvider = { name, baseUrl, apiKey, protocol: setupProtocol, models: found }
      setupPhase = 'review'
      setupMessage = found.length ? copy().picker.preview(found.length) + '\n' + found.slice(0, 12).join(' · ') : copy().picker.emptyPreview
      publishSetup()
    } catch (error) {
      if (!controller.signal.aborted) {
        backSetup()
        setError(messageOf(error))
      }
    } finally {
      if (discovery === controller) discovery = null
    }
  }

  async function confirmProvider(): Promise<void> {
    const pending = pendingProvider
    if (!pending || savingProvider) return
    savingProvider = true
    try {
      const original = editingProvider
      if (original) {
        const revision = reviseProvider(providers, modelProfiles, activeProfile, original, pending)
        if (!revision) throw new UserFacingError(copy().picker.duplicateProvider)
        await persistRevision(settings, revision, activeProfile, AbortSignal.timeout(15_000))
        providers = revision.providers
        modelProfiles = revision.profiles
        activeProfile = revision.active
      } else {
        await storeProvider(pending)
      }
      exitProviderForm()
      if (original) {
        renderer.notify(copy().picker.providerUpdated, 'status')
      } else if (!modelName || retryText !== null) {
        const group = knownProviders().find(item => sameProvider(item, pending))
        openModels(group ?? null)
      } else {
        renderer.notify(copy().picker.providerSaved, 'status')
      }
    } catch (error) {
      setupMessage = copy().picker.saveProviderFailed(messageOf(error))
      publishSetup()
    } finally {
      savingProvider = false
    }
  }

  function settingItems(): SettingItem[] {
    const c = copy().settings
    const recapProvider = settingsValues['recap.provider'] ?? 'current'
    const provider = settingsValues['approver.provider'] ?? 'current'
    return [
      {
        key: 'theme',
        label: c.theme,
        kind: 'choice',
        values: listThemeNames().length > 0 ? listThemeNames() : [tuiConfig.theme],
      },
      { key: 'language', label: c.language, kind: 'choice', values: ['en', 'zh-CN'] },
      { key: 'notify', label: c.notify, kind: 'boolean' },
      { key: 'copyOnSelect', label: c.copyOnSelect, kind: 'boolean' },
      { key: 'scrollOnSend', label: c.scrollOnSend, kind: 'boolean' },
      {
        key: 'panelHeight',
        label: c.panelHeight,
        kind: 'choice',
        values: ['6', '8', '12', '16'],
      },
      {
        key: 'scrollbar',
        label: c.scrollbar,
        kind: 'choice',
        values: ['always', 'overflow', 'scrolling', 'hidden'],
      },
      {
        key: 'suggestionLimit',
        label: c.suggestionLimit,
        kind: 'choice',
        values: ['4', '6', '8', '12', '16'],
      },
      { key: 'recap.enabled', label: c.autoRecap, kind: 'boolean' },
      {
        key: 'recap.provider',
        label: c.recapModel,
        kind: 'choice',
        values: ['current', 'endpoint'],
      },
      ...(recapProvider === 'endpoint'
        ? [
            { key: 'recap.baseUrl' as const, label: c.recapEndpoint, kind: 'text' as const },
            { key: 'recap.model' as const, label: c.recapModelName, kind: 'text' as const },
            { key: 'recap.apiKey' as const, label: c.recapApiKey, kind: 'secret' as const },
          ]
        : []),
      {
        key: 'approver.provider',
        label: c.approver,
        kind: 'choice',
        values: ['current', 'endpoint', 'allow-all', 'ask'],
      },
      ...(provider === 'endpoint'
        ? [
            { key: 'approver.baseUrl' as const, label: c.approverEndpoint, kind: 'text' as const },
            { key: 'approver.model' as const, label: c.approverModel, kind: 'text' as const },
            { key: 'approver.apiKey' as const, label: c.approverApiKey, kind: 'secret' as const },
          ]
        : []),
      ...settingsSchema,
    ]
  }

  function settingsTabs(): readonly string[] {
    return copy().settings.tabs
  }

  function settingsItemsForTab(): SettingItem[] {
    const all = settingItems()
    const display = ['theme', 'language', 'notify', 'copyOnSelect', 'scrollOnSend', 'suggestionLimit', 'panelHeight', 'scrollbar']
    if (settingsTab === 0) {
      return all.filter((item) => display.includes(item.key))
    }
    if (settingsTab === 1) return all.filter((item) => item.key.startsWith('recap.'))
    if (settingsTab === 2) return all.filter((item) => item.key.startsWith('approver.'))
    return all.filter(
      (item) =>
        !display.includes(item.key) &&
        !item.key.startsWith('recap.') &&
        !item.key.startsWith('approver.'),
    )
  }

  function settingsVisibleItems(): SettingItem[] {
    const query = settingsSearch.trim().toLowerCase()
    const items = settingsItemsForTab()
    if (query.length === 0) return items
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(query) || item.key.toLowerCase().includes(query),
    )
  }

  function settingValue(item: SettingItem): string {
    if (item.key === 'theme' || item.key === 'language') return tuiConfig[item.key]
    if (item.key === 'notify') return tuiConfig.notify
    if (item.key === 'copyOnSelect') return tuiConfig.copyOnSelect
    if (item.key === 'scrollOnSend') return tuiConfig.scrollOnSend
    if (item.key === 'panelHeight') return String(tuiConfig.panelHeight)
    if (item.key === 'scrollbar') return tuiConfig.scrollbar
    if (item.key === 'suggestionLimit') return String(tuiConfig.suggestionLimit)
    if (item.key === 'recap.enabled') return settingsValues['recap.enabled'] ?? 'on'
    if (item.key === 'recap.provider') return settingsValues['recap.provider'] ?? 'current'
    if (item.key === 'approver.provider') {
      return settingsValues['approver.provider'] ?? 'current'
    }
    return settingsValues[item.key] ?? item.defaultValue ?? ''
  }

  function settingDisplay(item: SettingItem): string {
    const c = copy().settings
    const value = settingValue(item)
    if (item.kind === 'secret') return value.length > 0 ? c.secretSet : c.valueEmpty
    if (item.key === 'approver.provider') {
      const labels: Record<string, string> = {
        current: c.approverCurrent,
        endpoint: c.approverEndpointValue,
        'allow-all': c.approverAllowAll,
        ask: c.approverAsk,
      }
      return labels[value] ?? value
    }
    return value.length > 0 ? value : c.valueEmpty
  }

  function settingsModal(): void {
    const c = copy().settings
    const items = settingsVisibleItems()
    settingsIndex = clampSelect(settingsIndex, items.length)
    const theme = createTheme(colorEnabled(), colors())
    const editing = settingsEdit
    const labelWidth = Math.max(0, ...items.map((item) => textWidth(item.label)))
    const currentLabel = padToWidth(items[settingsIndex]?.label ?? '', labelWidth)
    const input =
      editing === null
        ? undefined
        : {
            value:
              editing.input.mask === true
                ? '*'.repeat(editing.input.value.length)
                : editing.input.value,
            cursor: editing.input.cursor,
            placeholder: '',
            prefix: `${currentLabel}  `,
          }
    const rows = selectRows(
      {
        options: items.map((item) => ({
          label: padToWidth(item.label, labelWidth),
          description: settingDisplay(item),
        })),
        index: settingsIndex,
        showSelection: settingsFocus === 'content',
        width: Math.max(1, terminal.columns - 3),
        ...(input === undefined ? {} : { input, inputIndex: settingsIndex }),
      },
      theme,
    )
    const lines = [
      ...rows.map((row) => row.text),
      theme.faint(
        editing !== null
          ? c.save
          : settingsFocus === 'tabs'
            ? c.tabsHint
            : settingsFocus === 'search'
              ? c.searchHint
              : c.listHint,
      ),
    ]
    set({
      type: 'modal',
      modal: {
        title: c.title,
        lines,
        selectCount: items.length,
        tabs: settingsTabs(),
        tabIndex: settingsTab,
        tabFocus: settingsFocus,
        search: settingsSearch,
        searchActive: settingsFocus === 'search',
        searchPlaceholder: c.searchPlaceholder,
        pinned: 3,
        reserve: 1,
        dismissible: true,
        ensureVisible: settingsIndex,
      },
    })
    settingsOpen = true
  }

  async function openSettings(startIndex = 0): Promise<void> {
    try {
      settingsValues = (await settings.call('all', {})) as Record<string, string>
    } catch (error) {
      settingsValues = {}
      setError(copy().settings.readFailed(messageOf(error)))
    }

    settingsSchema = []
    let activePlugins: Set<string> | null = null
    try {
      activePlugins = new Set(
        (await pluginStatus())
          .filter((plugin) => plugin.state === 'active')
          .map((plugin) => plugin.name),
      )
    } catch {
      // 插件状态不可用时不过滤注册项，避免把本可用的配置藏掉
    }
    try {
      const groups = (await settings.call('schema', {})) as Array<{
        plugin?: unknown
        items?: unknown
      }>
      for (const group of Array.isArray(groups) ? groups : []) {
        if (group === null || typeof group !== 'object') continue
        const plugin = (group as { plugin?: unknown }).plugin
        const items = (group as { items?: unknown }).items
        if (typeof plugin !== 'string' || !Array.isArray(items)) continue
        if (activePlugins !== null && !activePlugins.has(plugin)) continue

        for (const raw of items) {
          if (raw === null || typeof raw !== 'object') continue
          const item = raw as Record<string, unknown>
          const key = item['key']
          const label = item['label']
          const kind = item['kind']
          if (typeof key !== 'string' || typeof label !== 'string') continue
          if (kind !== 'boolean' && kind !== 'choice' && kind !== 'text' && kind !== 'secret') {
            continue
          }
          const values = Array.isArray(item['values'])
            ? item['values'].filter((value): value is string => typeof value === 'string')
            : undefined
          if (kind === 'choice' && (values === undefined || values.length === 0)) continue
          const defaultValue = typeof item['default'] === 'string' ? item['default'] : undefined
          settingsSchema.push({
            key,
            label: `[${plugin}] ${label}`,
            kind,
            ...(values === undefined ? {} : { values }),
            ...(defaultValue === undefined ? {} : { defaultValue }),
          })
        }
      }
    } catch (error) {
      setError(copy().settings.readSchemaFailed(messageOf(error)))
    }

    providerOpen = false
    sessionsOpen = false
    settingsEdit = null
    settingsTab = 0
    settingsFocus = 'tabs'
    settingsSearch = ''
    settingsIndex = startIndex
    settingsModal()
  }

  function closeSettings(): void {
    settingsEdit = null
    settingsOpen = false
    set({ type: 'modal', modal: null })
  }

  function infoLines(text: string | undefined): string[] {
    return filterPanelLines(
      (text ?? copy().panels.noContent).split('\n'),
      infoSearch,
      tuiConfig.language,
    )
  }

  function paintedInfoLines(text: string | undefined, theme: Theme): string[] {
    return infoLines(text).map((line) => paintInfoLine(line, theme))
  }

  function paintContextBar(line: string, theme: Theme): string {
    let filled = 0
    let empty = 0
    for (const character of line) {
      if (character === '█') filled += 1
      else if (character === '░') empty += 1
    }
    if (filled + empty === 0) return paintInfoLine(line, theme)
    const pct = state.contextPct
    const tone = pct === null ? theme.muted : contextTone(theme, pct, state.contextDangerAt)
    const filledText = '█'.repeat(filled)
    const paintedFill = pct !== null && pct >= state.contextDangerAt
      ? theme.bold(tone(filledText))
      : tone(filledText)
    return `${paintedFill}${theme.faint('░'.repeat(empty))}`
  }

  function infoHint(): string {
    const c = copy().panels
    if (infoFocus === 'tabs') return c.infoTabsHint
    if (infoFocus === 'search') {
      return c.infoSearchHint
    }
    return c.infoScrollHint
  }

  function infoMaxScroll(text: string | undefined): number {
    return Math.max(0, infoLines(text).length - Math.max(1, tuiConfig.panelHeight))
  }

  function handleInfoPanelKey(
    key: Key,
    binding: {
      readonly count: number
      readonly index: () => number
      readonly setIndex: (index: number) => void
      readonly maxScroll: () => number
      readonly render: () => void
      readonly close: () => void
      readonly refresh: () => void
    },
    forceCancel = false,
  ): void {
    if (infoFocus !== 'search' && key.type === 'text' && key.text === '/') {
      infoFocusBeforeSearch = infoFocus === 'content' ? 'content' : 'tabs'
      infoFocus = 'search'
      binding.render()
      return
    }

    if (infoFocus === 'search') {
      if (cancels(key, forceCancel)) {
        infoFocus = infoFocusBeforeSearch
        set({ type: 'scroll', scroll: 0 })
        binding.render()
        return
      }
      if (key.type === 'ctrl' && key.key === 'u') {
        infoSearch = ''
        set({ type: 'scroll', scroll: 0 })
        binding.render()
        return
      }
      if (key.type === 'backspace') {
        infoSearch = infoSearch.slice(0, -1)
        set({ type: 'scroll', scroll: 0 })
        binding.render()
        return
      }
      if (key.type === 'text') {
        infoSearch += key.text
        set({ type: 'scroll', scroll: 0 })
        binding.render()
        return
      }
    }

    if (cancels(key, forceCancel)) {
      binding.close()
      return
    }
    if (key.type === 'escape' || key.type === 'ctrl-c') return

    const action = panelKeyAction(
      {
        focus: infoFocus,
        index: binding.index(),
        count: binding.count,
        scroll: state.scroll,
        maxScroll: binding.maxScroll(),
        hasSearch: true,
      },
      key,
    )

    switch (action.type) {
      case 'close':
        binding.close()
        return
      case 'focus': {
        const before = infoFocus
        if (action.focus === 'search') {
          infoFocusBeforeSearch = before === 'content' ? 'content' : 'tabs'
        }
        infoFocus = action.focus
        if (action.focus === 'tabs' || (action.focus === 'content' && before === 'search')) {
          set({ type: 'scroll', scroll: 0 })
        }
        binding.render()
        return
      }
      case 'index':
        binding.setIndex(action.index)
        set({ type: 'scroll', scroll: 0 })
        binding.render()
        return
      case 'scroll':
        set({ type: 'scroll', scroll: action.scroll })
        return
      case 'refresh':
        binding.refresh()
        return
      case 'none':
        return
    }
  }

  function statusModal(): void {
    const c = copy().panels
    const tabs = [c.overview, c.version]
    statusIndex = clampSelect(statusIndex, tabs.length)
    const detail = statusTexts[statusIndex] ?? c.noContent
    const theme = createTheme(colorEnabled(), colors())
    set({
      type: 'modal',
      modal: {
        title: c.state,
        lines: [...paintedInfoLines(detail, theme), theme.faint(infoHint())],
        tabs,
        tabIndex: statusIndex,
        tabFocus: infoFocus,
        search: infoSearch,
        searchActive: infoFocus === 'search',
        searchPlaceholder: c.searchingStatus,
        pinned: 3,
        reserve: 1,
        dismissible: true,
      },
    })
    statusOpen = true
  }

  async function loadStatus(): Promise<void> {
    const c = copy().panels
    try {
      const [overview, version] = await Promise.all([
        executeCommand('/status', async () => true, undefined, copy()),
        executeCommand('/version', async () => true, undefined, copy()),
      ])
      statusTexts = [overview ?? c.statusUnavailable, version ?? c.versionUnavailable]
      if (statusOpen) statusModal()
    } catch (error) {
      statusTexts = [c.readStatusFailed(messageOf(error))]
      if (statusOpen) statusModal()
    }
  }

  async function openStatus(startIndex = 0): Promise<void> {
    const c = copy().panels
    panelScrollBefore = state.scroll
    statusOpen = true
    statusIndex = startIndex
    infoFocus = 'tabs'
    infoFocusBeforeSearch = 'tabs'
    infoSearch = ''
    statusTexts = []
    set({ type: 'scroll', scroll: 0 })
    set({ type: 'modal', modal: { title: c.state, lines: [c.loadingStatus] } })
    await loadStatus()
  }

  function handleStatusKey(key: Key, forceCancel = false): void {
    handleInfoPanelKey(key, {
      count: 2,
      index: () => statusIndex,
      setIndex: (index) => {
        statusIndex = index
      },
      maxScroll: () => infoMaxScroll(statusTexts[statusIndex]),
      render: statusModal,
      close: () => {
        statusOpen = false
        set({ type: 'modal', modal: null })
        set({ type: 'scroll', scroll: panelScrollBefore })
      },
      refresh: () => {
        void loadStatus()
      },
    }, forceCancel)
  }

  function pluginsModal(): void {
    const c = copy().panels
    const tabs = [c.installed, c.running, c.error]
    pluginsIndex = clampSelect(pluginsIndex, tabs.length)
    const detail = pluginsTexts[pluginsIndex] ?? c.noContent
    const theme = createTheme(colorEnabled(), colors())
    set({
      type: 'modal',
      modal: {
        title: c.plugin,
        lines: [...paintedInfoLines(detail, theme), theme.faint(infoHint())],
        tabs,
        tabIndex: pluginsIndex,
        tabFocus: infoFocus,
        search: infoSearch,
        searchActive: infoFocus === 'search',
        searchPlaceholder: c.searchingStatus,
        pinned: 3,
        reserve: 1,
        dismissible: true,
      },
    })
    pluginsOpen = true
  }

  async function loadPlugins(): Promise<void> {
    const c = copy().panels
    try {
      const installed = listInstalled()
      const status = await pluginStatus()
      const details = await pluginDetails(copy())
      const failed = status.filter((plugin) => plugin.state !== 'active')
      pluginsTexts = [
        installed.length > 0
          ? installed.map((plugin) => `${plugin.name}@${plugin.version}`).join('\n')
          : c.noPlugins,
        details.length > 0 ? details.join('\n') : c.noRunningPlugins,
        failed.length > 0
          ? failed
              .map(
                (plugin) =>
                  `${plugin.name} ${plugin.state}${(plugin.reason ?? '').length > 0 ? `\n  ${plugin.reason}` : ''}`,
              )
              .join('\n')
          : c.noFailedPlugins,
      ]
      if (pluginsOpen) pluginsModal()
    } catch (error) {
      pluginsTexts = [c.readPluginsFailed(messageOf(error))]
      if (pluginsOpen) pluginsModal()
    }
  }

  async function openPlugins(): Promise<void> {
    const c = copy().panels
    panelScrollBefore = state.scroll
    pluginsOpen = true
    pluginsIndex = 0
    infoFocus = 'tabs'
    infoFocusBeforeSearch = 'tabs'
    infoSearch = ''
    pluginsTexts = []
    set({ type: 'scroll', scroll: 0 })
    set({ type: 'modal', modal: { title: c.plugin, lines: [c.loadingPlugins] } })
    await loadPlugins()
  }

  function handlePluginsKey(key: Key, forceCancel = false): void {
    handleInfoPanelKey(key, {
      count: 3,
      index: () => pluginsIndex,
      setIndex: (index) => {
        pluginsIndex = index
      },
      maxScroll: () => infoMaxScroll(pluginsTexts[pluginsIndex]),
      render: pluginsModal,
      close: () => {
        pluginsOpen = false
        set({ type: 'modal', modal: null })
        set({ type: 'scroll', scroll: panelScrollBefore })
      },
      refresh: () => {
        void loadPlugins()
      },
    }, forceCancel)
  }

  function mcpModal(): void {
    const c = copy().panels
    const tabs = [c.server, c.tools, c.config, c.warnings]
    mcpIndex = clampSelect(mcpIndex, tabs.length)
    const detail = mcpTexts[mcpIndex] ?? c.noContent
    const theme = createTheme(colorEnabled(), colors())
    set({
      type: 'modal',
      modal: {
        title: 'MCP',
        lines: [...paintedInfoLines(detail, theme), theme.faint(infoHint())],
        tabs,
        tabIndex: mcpIndex,
        tabFocus: infoFocus,
        search: infoSearch,
        searchActive: infoFocus === 'search',
        searchPlaceholder: c.searchingStatus,
        pinned: 3,
        reserve: 1,
        dismissible: true,
      },
    })
    mcpOpen = true
  }

  async function loadMcp(): Promise<void> {
    const c = copy().panels
    try {
      const sources = (await tools.call('sources', {})) as unknown
      const entry = mcpSource(sources)
      if (entry === undefined) {
        mcpTexts = [
          copy().command.mcpPluginMissing,
          c.noMcpTools,
          c.noConfigFiles,
          c.noWarnings,
        ]
      } else {
        const info = (entry.info ?? {}) as {
          files?: unknown
          configured?: unknown
          connected?: unknown
          tools?: unknown
          warnings?: unknown
        }
        const strings = (value: unknown): string[] =>
          Array.isArray(value)
            ? value.filter((item): item is string => typeof item === 'string')
            : []
        const configured = strings(info.configured)
        const connected = new Set(strings(info.connected))
        const toolsList = strings(info.tools)
        const files = strings(info.files)
        const warnings = strings(info.warnings)
        mcpTexts = [
          configured.length > 0
            ? configured
                .map((name) => `${connected.has(name) ? '✓' : '✗'} ${name}`)
                .join('\n')
            : c.noServers,
          toolsList.length > 0 ? toolsList.join('\n') : c.noMcpTools,
          files.length > 0 ? files.join('\n') : c.noConfigFiles,
          warnings.length > 0 ? warnings.join('\n') : c.noWarnings,
        ]
      }
      if (mcpOpen) mcpModal()
    } catch (error) {
      mcpTexts = [c.readMcpFailed(messageOf(error))]
      if (mcpOpen) mcpModal()
    }
  }

  async function openMcp(): Promise<void> {
    const c = copy().panels
    panelScrollBefore = state.scroll
    mcpOpen = true
    mcpIndex = 0
    infoFocus = 'tabs'
    infoFocusBeforeSearch = 'tabs'
    infoSearch = ''
    mcpTexts = []
    set({ type: 'scroll', scroll: 0 })
    set({ type: 'modal', modal: { title: 'MCP', lines: [c.loadingMcp] } })
    await loadMcp()
  }

  function handleMcpKey(key: Key, forceCancel = false): void {
    handleInfoPanelKey(key, {
      count: 4,
      index: () => mcpIndex,
      setIndex: (index) => {
        mcpIndex = index
      },
      maxScroll: () => infoMaxScroll(mcpTexts[mcpIndex]),
      render: mcpModal,
      close: () => {
        mcpOpen = false
        set({ type: 'modal', modal: null })
        set({ type: 'scroll', scroll: panelScrollBefore })
      },
      refresh: () => {
        void loadMcp()
      },
    }, forceCancel)
  }

  function contextModal(): void {
    const c = copy().panels
    const tabs = [c.occupancy, c.details]
    contextIndex = clampSelect(contextIndex, tabs.length)
    const detail = contextTexts[contextIndex] ?? c.noContent
    const theme = createTheme(colorEnabled(), colors())
    const lines = infoLines(detail).map((line, index) =>
      contextIndex === 0 && index === 0
        ? paintContextBar(line, theme)
        : contextIndex === 0
          ? paintContextInfoLine(line, theme, state.contextPct, state.contextDangerAt)
          : paintInfoLine(line, theme),
    )
    set({
      type: 'modal',
      modal: {
        title: c.context,
        lines: [...lines, theme.faint(infoHint())],
        tabs,
        tabIndex: contextIndex,
        tabFocus: infoFocus,
        search: infoSearch,
        searchActive: infoFocus === 'search',
        searchPlaceholder: c.searchingStatus,
        pinned: 3,
        reserve: 1,
        dismissible: true,
      },
    })
    contextOpen = true
  }

  async function loadContext(): Promise<void> {
    const c = copy().panels
    try {
      const window = await modelContextWindow()
      const pct = state.contextPct
      const barWidth = 36
      const filled =
        pct === null ? 0 : Math.max(0, Math.min(barWidth, Math.round((pct / 100) * barWidth)))
      const bar = `${'█'.repeat(filled)}${'░'.repeat(barWidth - filled)}`
      const report = await contextReport(window)
      contextTexts = [
        [bar, ...report.occupancy].join('\n'),
        report.details.join('\n'),
      ]
      if (contextOpen) contextModal()
    } catch (error) {
      contextTexts = [c.readContextFailed(messageOf(error))]
      if (contextOpen) contextModal()
    }
  }

  async function openContext(): Promise<void> {
    const c = copy().panels
    panelScrollBefore = state.scroll
    contextOpen = true
    contextIndex = 0
    infoFocus = 'tabs'
    infoFocusBeforeSearch = 'tabs'
    infoSearch = ''
    contextTexts = []
    set({ type: 'scroll', scroll: 0 })
    set({ type: 'modal', modal: { title: c.context, lines: [c.loadingContext] } })
    await loadContext()
  }

  function handleContextKey(key: Key, forceCancel = false): void {
    handleInfoPanelKey(key, {
      count: 2,
      index: () => contextIndex,
      setIndex: (index) => {
        contextIndex = index
      },
      maxScroll: () => infoMaxScroll(contextTexts[contextIndex]),
      render: contextModal,
      close: () => {
        contextOpen = false
        set({ type: 'modal', modal: null })
        set({ type: 'scroll', scroll: panelScrollBefore })
      },
      refresh: () => {
        void loadContext()
      },
    }, forceCancel)
  }

  function selectPanelTab(index: number): boolean {
    if (statusOpen) {
      statusIndex = clampSelect(index, 2)
      infoFocus = 'tabs'
      set({ type: 'scroll', scroll: 0 })
      statusModal()
      return true
    }
    if (pluginsOpen) {
      pluginsIndex = clampSelect(index, 3)
      infoFocus = 'tabs'
      set({ type: 'scroll', scroll: 0 })
      pluginsModal()
      return true
    }
    if (mcpOpen) {
      mcpIndex = clampSelect(index, 4)
      infoFocus = 'tabs'
      set({ type: 'scroll', scroll: 0 })
      mcpModal()
      return true
    }
    if (contextOpen) {
      contextIndex = clampSelect(index, 2)
      infoFocus = 'tabs'
      set({ type: 'scroll', scroll: 0 })
      contextModal()
      return true
    }
    if (settingsOpen) {
      settingsTab = clampSelect(index, settingsTabs().length)
      settingsFocus = 'tabs'
      settingsIndex = 0
      settingsModal()
      return true
    }
    return false
  }

  function historyMessages(records: readonly SessionRecord[]): ViewMessage[] {
    sessionInput = 0
    sessionOutput = 0
    for (const record of records) {
      sessionInput += record.usage?.inputTokens ?? 0
      sessionOutput += record.usage?.outputTokens ?? 0
    }
    return buildHistoryMessages(records, tuiConfig.language, formatWorked)
  }

  function sessionLabel(summary: SessionSummary): string {
    const preview = summary.preview.length > 0 ? `  ${summary.preview}` : ''
    const storage =
      summary.storage === undefined
        ? ''
        : `[${storageLabel(summary.storage, copy())}] `
    return copy().sessions.entry(storage, summary.id, summary.turns, preview)
  }

  function sessionsModal(): void {
    const c = copy().sessions
    const theme = createTheme(colorEnabled(), colors())
    const query = sessionSearch.trim().toLowerCase()
    sessionVisible =
      query.length === 0
        ? sessionChoices
        : sessionChoices.filter((summary) => sessionLabel(summary).toLowerCase().includes(query))
    sessionIndex = clampSelect(sessionIndex, sessionVisible.length)
    const rows = selectRows(
      {
        options: sessionVisible.map((summary) => ({ label: sessionLabel(summary) })),
        index: sessionIndex,
        showSelection: !sessionSearchActive,
        width: Math.max(1, terminal.columns - 3),
      },
      theme,
    )
    const lines = [
      ...rows.map((row) => row.text),
      theme.faint(
        sessionSearchActive ? c.filterHint : c.selectHint,
      ),
    ]
    set({
      type: 'modal',
      modal: {
        title: c.title,
        lines,
        selectCount: rows.length,
        selectIndices: rows.map((row) => row.index),
        search: sessionSearch,
        searchActive: sessionSearchActive,
        searchPlaceholder: c.searchPlaceholder,
        pinned: 2,
        reserve: 1,
        dismissible: true,
        ensureVisible: sessionIndex,
      },
    })
    sessionsOpen = true
  }

  async function openSessions(): Promise<void> {
    try {
      const list = (await loop.call('sessions', {})) as SessionSummary[]
      if (!Array.isArray(list) || list.length === 0) {
        set({ type: 'system', text: copy().sessions.noSaved })
        return
      }
      sessionChoices = list
      sessionVisible = list
      sessionIndex = 0
      sessionSearch = ''
      sessionSearchActive = false
      settingsOpen = false
      sessionsModal()
    } catch (error) {
      setError(copy().sessions.readFailed(messageOf(error)))
    }
  }

  function cancelIdleRecap(): void {
    if (recapTimer !== null) {
      clearTimeout(recapTimer)
      recapTimer = null
    }
  }

  function recapDelay(): number {
    const parsed = Number(process.env['XATION_RECAP_IDLE_MS'] ?? '')
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 300_000
  }

  function showStoredRecap(sessionId: string): void {
    const recap = loadRecap(xationHome(), sessionId)
    if (recap === null) return
    const when = recap.at > 0 ? new Date(recap.at).toLocaleString() : ''
    set({
      type: 'system',
      text:
        when.length > 0
          ? copy().sessions.recapWithTime(when, recap.text)
          : copy().sessions.recap(recap.text),
    })
  }

  async function runIdleRecap(): Promise<void> {
    recapTimer = null

    try {
      const stored = (await settings.call('all', {})) as Record<string, string>
      if ((stored['recap.enabled'] ?? 'on') === 'off') return
      if (active !== null) return

      const before = (await loop.call('sessionInfo', {})) as {
        id?: string
        messages?: number
      }
      const id = before.id ?? ''
      const messages = before.messages ?? 0
      if (id.length === 0 || messages <= 0) return

      const text = await generateRecapText(tuiConfig.language)
      if (text === null || active !== null) return

      const after = (await loop.call('sessionInfo', {})) as {
        id?: string
        messages?: number
      }
      if ((after.id ?? '') !== id || (after.messages ?? 0) !== messages) return

      saveRecap(xationHome(), id, messages, text)
      set({ type: 'system', text: copy().sessions.recap(text) })
    } catch (error) {
      setError(copy().sessions.autoRecapFailed(messageOf(error)))
    }
  }

  function scheduleIdleRecap(): void {
    cancelIdleRecap()
    recapTimer = setTimeout(() => {
      void runIdleRecap()
    }, recapDelay())
    recapTimer.unref()
  }

  async function resumeSession(input: {
    readonly sessionId?: string
    readonly latest?: boolean
  }): Promise<void> {
    if (active !== null) {
      set({ type: 'system', text: copy().sessions.resumeBlocked })
      return
    }

    try {
      const data = (await loop.call('resume', input)) as SessionRecords
      await clearSessionModelOverride()
      set({ type: 'status', status: { model: modelName } })
      set({ type: 'effort', effort })
      const contextWindow = await modelContextWindow()
      sessionsOpen = false
      lastAnswer = ''
      set({ type: 'modal', modal: null })
      set({ type: 'history', messages: historyMessages(data.records) })
      set({
        type: 'usage',
        ...sessionUsageFromRecords(data.records, contextWindow),
      })
      showStoredRecap(data.id)
    } catch (error) {
      setError(copy().sessions.resumeFailed(messageOf(error)))
    }
  }

  function chooseSession(index: number): void {
    const summary = sessionVisible[clampSelect(index, sessionVisible.length)]
    if (summary === undefined) return
    sessionsOpen = false
    set({ type: 'modal', modal: null })
    void resumeSession({ sessionId: summary.id })
  }

  function handleSessionsKey(key: Key, forceCancel = false): void {
    if (sessionSearchActive) {
      if (cancels(key, forceCancel)) {
        sessionSearchActive = false
      } else if (key.type === 'down' || key.type === 'enter') {
        sessionSearchActive = false
      } else if (key.type === 'backspace') {
        sessionSearch = sessionSearch.slice(0, -1)
        sessionIndex = 0
      } else if (key.type === 'text') {
        sessionSearch += key.text
        sessionIndex = 0
      } else {
        return
      }
      sessionsModal()
      return
    }

    if (cancels(key, forceCancel)) {
      sessionsOpen = false
      set({ type: 'modal', modal: null })
      return
    }
    if (key.type === 'text' && key.text === '/') {
      sessionSearchActive = true
      sessionsModal()
      return
    }
    if (key.type === 'up' && sessionIndex === 0) {
      sessionSearchActive = true
      sessionsModal()
      return
    }
    if (key.type === 'up' || key.type === 'down') {
      sessionIndex = moveSelect(sessionIndex, key.type === 'up' ? -1 : 1, sessionVisible.length)
      sessionsModal()
      return
    }
    if (key.type === 'enter') chooseSession(sessionIndex)
  }

  function rewindLabel(record: SessionRecord): string {
    const when = record.at === undefined ? '' : `${new Date(record.at).toLocaleTimeString()}  `
    const preview = record.content.replace(/\s+/g, ' ').trim().slice(0, 80)
    return `${when}${preview.length > 0 ? preview : copy().rewind.emptyMessage}`
  }

  function rewindModal(): void {
    const c = copy().rewind
    const theme = createTheme(colorEnabled(), colors())
    const rows = selectRows(
      {
        options: rewindChoices.map((choice) => ({ label: rewindLabel(choice.record) })),
        index: rewindIndex,
        width: Math.max(1, terminal.columns - 3),
      },
      theme,
    )
    const lines = [
      ...rows.map((row) => row.text),
      theme.faint(c.selectHint),
    ]
    set({
      type: 'modal',
      modal: {
        title: c.title,
        lines,
        selectCount: rewindChoices.length,
        pinned: 1,
        reserve: 1,
        dismissible: true,
        ensureVisible: rewindIndex,
      },
    })
    rewindOpen = true
  }

  async function openRewind(): Promise<void> {
    if (active !== null) {
      set({ type: 'system', text: copy().rewind.blocked })
      return
    }

    try {
      const records = (await loop.call('history', {})) as SessionRecord[]
      rewindChoices = records
        .map((record, index) => ({ index, record }))
        .filter((entry) => entry.record.role === 'user')
      if (rewindChoices.length === 0) {
        set({ type: 'system', text: copy().rewind.noUserMessages })
        return
      }
      rewindIndex = rewindChoices.length - 1
      rewindActionOpen = false
      rewindTarget = null
      settingsOpen = false
      sessionsOpen = false
      providerOpen = false
      rewindModal()
    } catch (error) {
      setError(copy().rewind.readFailed(messageOf(error)))
    }
  }

  function chooseRewindTarget(index: number): void {
    const choice = rewindChoices[clampSelect(index, rewindChoices.length)]
    if (choice === undefined) return
    rewindTarget = choice
    rewindOpen = false
    rewindActionOpen = true
    rewindActionIndex = 0
    rewindActionModal()
  }

  function rewindActionModal(): void {
    const c = copy().rewind
    const theme = createTheme(colorEnabled(), colors())
    const rows = selectRows(
      {
        options: REWIND_MODES.map((mode) => ({ label: c.actions[mode] })),
        index: rewindActionIndex,
        width: Math.max(1, terminal.columns - 3),
      },
      theme,
    )
    const lines = [
      ...rows.map((row) => row.text),
      theme.faint(c.actionHint),
    ]
    set({
      type: 'modal',
      modal: {
        title: c.actionTitle,
        lines,
        selectCount: REWIND_MODES.length,
        pinned: 1,
        reserve: 1,
        dismissible: true,
        ensureVisible: rewindActionIndex,
      },
    })
  }

  function handleRewindKey(key: Key, forceCancel = false): void {
    if (cancels(key, forceCancel)) {
      rewindOpen = false
      set({ type: 'modal', modal: null })
      return
    }
    if (key.type === 'up' || key.type === 'down') {
      rewindIndex = moveSelect(rewindIndex, key.type === 'up' ? -1 : 1, rewindChoices.length)
      rewindModal()
      return
    }
    if (key.type === 'enter') chooseRewindTarget(rewindIndex)
  }

  function handleRewindActionKey(key: Key, forceCancel = false): void {
    if (cancels(key, forceCancel)) {
      rewindActionOpen = false
      rewindOpen = true
      rewindModal()
      return
    }
    if (key.type === 'up' || key.type === 'down') {
      rewindActionIndex = moveSelect(
        rewindActionIndex,
        key.type === 'up' ? -1 : 1,
        REWIND_MODES.length,
      )
      rewindActionModal()
      return
    }
    if (key.type === 'enter') {
      const mode = REWIND_MODES[rewindActionIndex]
      if (mode !== undefined) void executeRewind(mode)
    }
  }

  async function executeRewind(mode: RewindMode): Promise<void> {
    const c = copy().rewind
    const target = rewindTarget
    rewindOpen = false
    rewindActionOpen = false
    rewindTarget = null
    set({ type: 'modal', modal: null })
    if (target === null) return

    const withFiles = mode !== 'conversation'
    const withConversation = mode !== 'files'
    const summarize = mode === 'summary'
    const messages: string[] = []

    try {
      if (withFiles) {
        if (target.record.at === undefined) {
          messages.push(c.noTimestamp)
        } else {
          messages.push(await runTool('rewind', { at: target.record.at }))
        }
      }

      if (withConversation) {
        const result = (await loop.call('rewind', {
          index: target.index,
          summarize,
        })) as {
          records: SessionRecord[]
          editorText: string
          dropped: number
          summarized: boolean
          id: string
        }
        await clearSessionModelOverride()
        set({ type: 'status', status: { model: modelName } })
        set({ type: 'effort', effort })
        lastAnswer = ''
        const contextWindow = await modelContextWindow()
        set({ type: 'history', messages: historyMessages(result.records) })
        set({
          type: 'usage',
          ...sessionUsageFromRecords(result.records, contextWindow),
        })
        if (result.editorText.length > 0) {
          editor = {
            ...createEditor(editor.history),
            text: result.editorText,
            cursor: result.editorText.length,
          }
          set({ type: 'input', text: result.editorText })
          set({ type: 'cursor', cursor: result.editorText.length })
        }
        messages.push(
          result.summarized
            ? c.summarized(result.dropped, result.id)
            : c.notSummarized(result.dropped, summarize, result.id),
        )
      }

      set({ type: 'system', text: messages.join('\n') })
    } catch (error) {
      setError(c.failed(messageOf(error)))
    }
  }

  async function doClear(storage?: string): Promise<void> {
    const c = copy()
    try {
      const result = (await loop.call(
        'clear',
        storage === undefined ? {} : { storage },
      )) as { id: string }
      await clearSessionModelOverride()
      set({ type: 'status', status: { model: modelName } })
      set({ type: 'effort', effort })

      lastAnswer = ''
      sessionInput = 0
      sessionOutput = 0
      set({ type: 'history', messages: [] })
      set({
        type: 'usage',
        inputTokens: 0,
        outputTokens: 0,
        contextWindow: 0,
        sessionTokens: 0,
      })
      set({ type: 'status', status: { tokens: 0 } })
      set({
        type: 'system',
        text: c.storagePanel.started(
          result.id,
          storage === undefined ? null : storageLabel(storage, c),
        ),
      })
    } catch (error) {
      setError(c.storagePanel.startFailed(messageOf(error)))
    }
  }

  async function doConvert(sessionId: string, storage: string): Promise<void> {
    const c = copy().storagePanel
    try {
      const result = (await loop.call('convertSession', {
        sessionId,
        storage,
      })) as {
        readonly from: string
        readonly to: string
        readonly records: number
        readonly converted: boolean
      }
      set({
        type: 'system',
        text: result.converted
          ? c.converted(
              sessionId,
              storageLabel(result.from, copy()),
              storageLabel(result.to, copy()),
              result.records,
            )
          : c.alreadyUses(sessionId, storageLabel(result.to, copy())),
      })
    } catch (error) {
      setError(c.convertFailed(messageOf(error)))
    }
  }

  async function runStorageAction(action: StorageAction, storage: string): Promise<void> {
    if (action.type === 'clear') {
      await doClear(storage)
      return
    }
    await doConvert(action.sessionId, storage)
  }

  function storageModal(): void {
    const c = copy().storagePanel
    const theme = createTheme(colorEnabled(), colors())
    const rows = selectRows(
      {
        options: storageChoices.map((name) => ({ label: storageLabel(name, copy()) })),
        index: storageIndex,
        width: Math.max(1, terminal.columns - 3),
      },
      theme,
    )
    const lines = [
      ...rows.map((row) => row.text),
      theme.faint(c.hint),
    ]
    set({
      type: 'modal',
      modal: {
        title: storageAction?.type === 'convert' ? c.convertTo : c.newSessionStorage,
        lines,
        selectCount: storageChoices.length,
        pinned: 1,
        reserve: 1,
        dismissible: true,
        ensureVisible: storageIndex,
      },
    })
    storageOpen = true
  }

  async function openStorageChoice(action: StorageAction): Promise<void> {
    try {
      const info = (await loop.call('sessionBackends', {})) as {
        available?: string[]
        default?: string
      }
      const available = Array.isArray(info.available) ? info.available : []
      if (available.length === 0) {
        set({
          type: 'system',
          text: copy().storagePanel.noStoragePlugins,
        })
        return
      }
      if (available.length === 1) {
        const only = available[0]
        if (only !== undefined) await runStorageAction(action, only)
        return
      }

      storageChoices = available
      storageIndex = Math.max(0, available.indexOf(info.default ?? ''))
      storageAction = action
      settingsOpen = false
      sessionsOpen = false
      providerOpen = false
      storageModal()
    } catch (error) {
      setError(copy().storagePanel.readFailed(messageOf(error)))
    }
  }

  function chooseStorage(index: number): void {
    const name = storageChoices[clampSelect(index, storageChoices.length)]
    const action = storageAction
    storageOpen = false
    storageAction = null
    set({ type: 'modal', modal: null })
    if (name === undefined || action === null) return
    void runStorageAction(action, name)
  }

  function handleStorageKey(key: Key, forceCancel = false): void {
    if (cancels(key, forceCancel)) {
      storageOpen = false
      storageAction = null
      set({ type: 'modal', modal: null })
      return
    }
    if (key.type === 'up' || key.type === 'down') {
      storageIndex = moveSelect(storageIndex, key.type === 'up' ? -1 : 1, storageChoices.length)
      storageModal()
      return
    }
    if (key.type === 'enter') chooseStorage(storageIndex)
  }

  async function maybeAskInitialStorage(): Promise<void> {
    if ((process.env['XATION_RESUME'] ?? '').length > 0) return
    if ((process.env['XATION_SESSION_STORAGE'] ?? '').length > 0) return

    try {
      const exists = (await loop.call('sessionExists', {})) as { exists?: boolean }
      if (exists.exists === true) return
      const info = (await loop.call('sessionBackends', {})) as { available?: string[] }
      if (!Array.isArray(info.available) || info.available.length < 2) return
      await openStorageChoice({ type: 'clear' })
    } catch {
      // 存储列表不可用时照常启动；首条消息会用默认后端
    }
  }

  async function showStorage(): Promise<void> {
    const c = copy()
    try {
      const info = (await loop.call('sessionBackends', {})) as {
        available?: string[]
        default?: string
      }
      const current = (await loop.call('sessionStorage', {})) as {
        storage?: string | null
      }
      const available = Array.isArray(info.available) ? info.available : []
      if (available.length === 0) {
        set({
          type: 'system',
          text: c.storagePanel.noStoragePlugins,
        })
        return
      }
      set({
        type: 'system',
        text: [
          c.command.storageAvailable(
            available
              .map((storage) => storageLabel(storage, c))
              .join(c.common.listSeparator),
          ),
          c.command.storageDefault(storageLabel(info.default ?? '', c)),
          c.command.storageCurrent(
            current.storage === null || current.storage === undefined
              ? c.common.unknown
              : storageLabel(current.storage, c),
          ),
        ].join('\n'),
      })
    } catch (error) {
      setError(c.storagePanel.readFailed(messageOf(error)))
    }
  }

  async function handleConvertCommand(rest: string): Promise<void> {
    const parts = rest.split(/\s+/).filter((part) => part.length > 0)
    const storage = parts[0] ?? ''
    const target = parts[1] ?? 'current'

    let sessionId = target
    if (sessionId === 'current' || sessionId.length === 0) {
      const info = (await loop.call('sessionInfo', {})) as { id?: string }
      sessionId = info.id ?? ''
    }
    if (sessionId.length === 0) {
      set({ type: 'system', text: copy().storagePanel.noSessionToConvert })
      return
    }
    if (storage.length === 0) {
      await openStorageChoice({ type: 'convert', sessionId })
      return
    }
    await doConvert(sessionId, storage)
  }

  function visibleModels(): ModelProfile[] {
    return filterModelProfiles(modelChoices, modelFilter)
  }

  function modelPickerOptions(): ModelPickerChoice[] {
    const visible = visibleModels()
    const choices: ModelPickerChoice[] = visible.map((profile) => ({
      kind: 'profile',
      profile,
    }))
    const query = modelFilter.trim()
    const normalizedQuery = query.toLowerCase().replace(/\s*\/\s*/g, '/')
    const exists = visible.some(
      (profile) =>
        profile.model.toLowerCase() === query.toLowerCase() ||
        `${profile.provider}/${profile.model}`.toLowerCase() === normalizedQuery,
    )
    if (query.length > 0 && !exists) {
      const template =
        modelScope !== null
          ? modelScope.profiles[0] ?? {
              provider: modelScope.name, baseUrl: modelScope.baseUrl, apiKey: modelScope.apiKey,
              protocol: providers.find(item => modelScope && sameProvider(item, modelScope))?.protocol ?? DEFAULT_MODEL_PROTOCOL,
              verified: false, model: query,
            }
          : activeProfile.baseUrl.length > 0 && activeProfile.provider.length > 0
            ? activeProfile
            : undefined
      if (template !== undefined) choices.push({ kind: 'new', template, model: query })
    }
    if (modelScope === null) {
      for (const group of knownProviders()) {
        if (!query || group.name.toLowerCase().includes(query.toLowerCase())) choices.push({ kind: 'scope', group })
      }
      choices.push({ kind: 'providers' })
    } else {
      choices.push({ kind: 'refresh', group: modelScope })
    }
    choices.push({ kind: 'connect' })
    return choices
  }

  function openModels(scope: ProviderGroup | null = null, initialFilter = ''): void {
    if (active !== null) {
      set({ type: 'system', text: copy().view.switchWhileBusy })
      return
    }
    if (!providerOpen) pickerScroll = state.scroll
    catalogMessage = ''
    actionMenu = null
    actionMenuIndex = 0
    confirmingModelDelete = null
    modelScope = scope
    modelFilter = initialFilter
    modelChoices = scope === null ? knownModelProfiles() : [...scope.profiles]
    const currentIndex = modelChoices.findIndex(isActiveModelProfile)
    providerIndex = initialFilter.length > 0 ? 0 : Math.max(0, currentIndex)
    choosingModel = true
    providerOpen = true
    set({ type: 'scroll', scroll: 0 })
    providerModal()
  }

  function closePicker(): void {
    discovery?.abort()
    discovery = null
    providerOpen = false
    choosingModel = false
    actionMenu = null
    actionMenuIndex = 0
    confirmingModelDelete = null
    providerMessage = ''
    modelScope = null
    modelFilter = ''
    set({ type: 'modal', modal: null })
    set({ type: 'scroll', scroll: pickerScroll })
  }

  function modelModal(): void {
    const c = copy().picker
    const theme = createTheme(colorEnabled(), colors())
    const choices = modelPickerOptions()
    providerIndex = clampSelect(providerIndex, choices.length)
    const options = choices.map((choice) => {
      if (choice.kind === 'scope') {
        return { label: `${c.byProvider} · ${choice.group.name}`, description: choice.group.baseUrl }
      }
      if (choice.kind === 'refresh') return { label: c.refresh, description: choice.group.baseUrl }
      if (choice.kind === 'profile') {
        const description = [
          isActiveModelProfile(choice.profile) ? c.current : '',
          protocolBadge(choice.profile),
          modelScope === null ? choice.profile.baseUrl : '',
        ]
          .filter((part) => part.length > 0)
          .join(' · ')
        return {
          label:
            modelScope === null
              ? `${choice.profile.provider} / ${choice.profile.model}`
              : choice.profile.model,
          description,
        }
      }
      if (choice.kind === 'new') {
        return {
          label: c.useModelWith(choice.model, choice.template.provider),
          description: choice.template.baseUrl,
        }
      }
      if (choice.kind === 'providers') {
        return { label: c.manageProviders, description: '/provider' }
      }
      return { label: c.addConnection, description: '/connect' }
    })
    const rows = selectRows(
      { options, index: providerIndex, width: Math.max(1, terminal.columns - 3) },
      theme,
    )
    set({
      type: 'modal',
      modal: {
        title:
          modelScope === null ? c.modelTitle : `${c.modelTitle} · ${modelScope.name}`,
        search: modelFilter,
        searchActive: true,
        searchPlaceholder: c.modelPlaceholder,
        lines: [...rows.map((row) => row.text), theme.faint(catalogMessage || c.modelHint)],
        selectCount: choices.length,
        pinned: 2,
        reserve: 1,
        dismissible: true,
        ensureVisible: providerIndex,
      },
    })
  }

  function providerModal(): void {
    if (choosingModel) return modelModal()
    const c = copy().picker
    const theme = createTheme(colorEnabled(), colors())
    providerIndex = clampSelect(providerIndex, providerChoices.length)
    const options = providerChoices.map((choice) => {
      if (choice.kind === 'group') {
        return {
          label: choice.group.name,
          description: c.providerSummary(
            choice.group.profiles.length,
            choice.group.baseUrl,
          ),
        }
      }
      if (choice.kind === 'preset') {
        return {
          label: choice.preset.label,
          description:
            choice.preset.model.length > 0
              ? `${choice.preset.model} · ${choice.preset.baseUrl}`
              : c.customConnection,
        }
      }
      return { label: c.addConnection, description: '/connect' }
    })
    const rows = selectRows(
      {
        options,
        index: providerIndex,
        width: Math.max(1, terminal.columns - 3),
      },
      theme,
    )
    const lines = [
      ...rows.map((row) => row.text),
      theme.faint(providerMessage || c.selectHint),
    ]
    set({
      type: 'modal',
      modal: {
        title: c.providerTitle,
        lines,
        selectCount: providerChoices.length,
        pinned: 1,
        reserve: 1,
        dismissible: true,
        ensureVisible: providerIndex,
      },
    })
    providerOpen = true
  }

  function actionMenuTarget(menu: PendingActionMenu): string {
    return menu.kind === 'provider' ? menu.group.name : profileLabel(menu.profile)
  }

  function actionMenuModal(): void {
    if (actionMenu === null) return
    const c = copy().picker
    const theme = createTheme(colorEnabled(), colors())
    const labels =
      actionMenu.kind === 'provider'
        ? [c.actionEdit, c.actionDelete]
        : [c.actionUse, c.actionDelete]
    const options = labels.map((label) => ({ label }))
    actionMenuIndex = clampSelect(actionMenuIndex, options.length)
    const rows = selectRows(
      {
        options,
        index: actionMenuIndex,
        width: Math.max(1, terminal.columns - 3),
      },
      theme,
    )
    set({
      type: 'modal',
      modal: {
        title: c.actionTitle(actionMenuTarget(actionMenu)),
        lines: [...rows.map((row) => row.text), theme.faint(c.actionHint)],
        selectCount: options.length,
        pinned: 1,
        reserve: 1,
        dismissible: true,
        ensureVisible: actionMenuIndex,
      },
    })
  }

  function openProviderActionMenu(group: ProviderGroup, index: number): void {
    actionMenu = { kind: 'provider', group, index }
    actionMenuIndex = 0
    providerIndex = index
    actionMenuModal()
  }

  function openModelActionMenu(profile: ModelProfile, index: number): void {
    actionMenu = { kind: 'model', profile, index }
    actionMenuIndex = 0
    providerIndex = index
    actionMenuModal()
  }

  function modelDeleteConfirmModal(profile: ModelProfile): void {
    const c = copy().picker
    const theme = createTheme(colorEnabled(), colors())
    const label = profileLabel(profile)
    const current =
      activeProfile.baseUrl.length > 0 &&
      activeProfile.model.length > 0 &&
      sameModelProfile(profile, activeProfile)
    const lines = [
      c.deleteModelSummary(label),
      ...(current ? [c.deleteModelActiveWarning] : []),
      theme.faint(c.confirmDeleteHint),
    ]
    set({
      type: 'modal',
      modal: {
        title: c.deleteModelTitle(label),
        lines,
        selectCount: 0,
        pinned: 1,
        reserve: 1,
        dismissible: true,
      },
    })
  }

  async function openProviderPicker(message = ''): Promise<void> {
    if (active !== null) {
      set({ type: 'system', text: copy().view.switchWhileBusy })
      return
    }
    if (!providerOpen) pickerScroll = state.scroll
    actionMenu = null
    actionMenuIndex = 0
    confirmingModelDelete = null
    providerMessage = message
    choosingModel = false
    modelScope = null
    const groups = knownProviders()
    let presets: Preset[] = []
    try {
      const loaded = (await setup.call('presets', {
        language: tuiConfig.language,
      })) as Preset[]
      presets = Array.isArray(loaded) ? loaded : []
    } catch (error) {
      setError(copy().view.readProvidersFailed(messageOf(error)))
    }

    const covered = new Set(groups.map((group) => group.baseUrl))
    const choices: ProviderChoice[] = groups.map((group) => ({ kind: 'group', group }))
    for (const preset of presets) {
      const baseUrl = preset.baseUrl.replace(/\/+$/, '')
      if (
        preset.id === 'custom' ||
        baseUrl.length === 0 ||
        covered.has(baseUrl) ||
        choices.some(
          (choice) =>
            choice.kind === 'preset' &&
            choice.preset.label === preset.label &&
            choice.preset.baseUrl.replace(/\/+$/, '') === baseUrl,
        )
      ) {
        continue
      }
      choices.push({ kind: 'preset', preset })
    }
    choices.push({ kind: 'connect' })
    providerChoices = choices
    providerIndex = Math.max(
      0,
      groups.findIndex(
        (group) =>
          group.name === activeProfile.provider &&
          group.baseUrl === activeProfile.baseUrl,
      ),
    )
    settingsOpen = false
    sessionsOpen = false
    providerModal()
  }

  async function syncModelUi(message: string): Promise<void> {
    set({ type: 'status', status: { model: modelName } })
    await refreshEffortLevels()
    set({ type: 'effort', effort })
    renderer.notify(message, 'status')
    const retry = retryText
    if (retry !== null) {
      retryText = null
      const images = retryImages
      retryImages = []
      await runTurn(retry, retry, images)
    }
  }

  async function switchToProfile(profile: ModelProfile): Promise<void> {
    if (modelSwitch) return
    if (hasModelEnvOverride()) {
      setError(copy().view.modelPinned)
      return
    }
    const change = saveAndActivateModelProfile(profile, copy()).then(() => true, (error: unknown) => {
      setError(copy().view.modelSwitchFailed(messageOf(error)))
      return false
    })
    modelSwitch = change
    try {
      if (await change) await syncModelUi(copy().picker.providerSelected(profileLabel(profile)))
    } finally {
      modelSwitch = null
    }
  }

  async function addModelWithTemplate(template: ModelProfile, model: string): Promise<void> {
    if (hasModelEnvOverride()) {
      setError(copy().view.modelPinned)
      return
    }
    const next = createModelProfile({
      provider: template.provider,
      baseUrl: template.baseUrl,
      apiKey: template.apiKey,
      model,
      protocol: template.protocol,
      verified: false,
    })
    if (next === null) {
      setError(copy().command.modelNotConfigured)
      return
    }
    await switchToProfile(next)
  }

  async function changeModelProtocol(value: string): Promise<void> {
    if (active !== null) {
      set({ type: 'system', text: copy().view.switchWhileBusy })
      return
    }
    if (hasModelEnvOverride()) {
      setError(copy().view.modelPinned)
      return
    }
    const protocol = normalizeModelProtocol(value)
    if (protocol === null) {
      setError(copy().command.protocolUnknown(value))
      return
    }
    if (activeProfile.baseUrl.length === 0 || activeProfile.model.length === 0) {
      setError(copy().command.modelNotConfigured)
      return
    }
    const next = createModelProfile({
      ...activeProfile,
      protocol,
      verified: false,
    })
    if (next === null) {
      setError(copy().command.modelNotConfigured)
      return
    }
    try {
      await saveAndActivateModelProfile(next, copy())
      await syncModelUi(copy().command.protocolSet(protocol))
    } catch (error) {
      setError(copy().view.modelSwitchFailed(messageOf(error)))
    }
  }

  async function chooseModelByText(query: string): Promise<void> {
    if (active !== null) {
      set({ type: 'system', text: copy().view.switchWhileBusy })
      return
    }
    if (hasModelEnvOverride()) {
      setError(copy().view.modelPinned)
      return
    }
    const resolution = resolveModelQuery(knownModelProfiles(), query)
    if (resolution.kind === 'profile') {
      await switchToProfile(resolution.profile)
      return
    }
    if (resolution.kind === 'provider') {
      openModels(resolution.group)
      return
    }
    if (resolution.kind === 'ambiguous') {
      openModels(null, query)
      return
    }

    const groups = knownProviders()
    const named = findProviderGroup(groups, query)
    if (named) return openModels(named)
    const scoped = groups.find(group => query.toLowerCase().startsWith(`${group.name.toLowerCase()}/`))
    if (scoped) return openModels(scoped, query.slice(scoped.name.length + 1))
    openModels(!activeProfile.baseUrl && groups.length === 1 ? groups[0] : null, query)
  }

  async function connectFlow(initial?: {
    readonly provider?: string
    readonly baseUrl?: string
    readonly apiKey?: string
    readonly protocol?: string
  }): Promise<void> {
    if (active !== null) {
      renderer.notify(copy().view.switchWhileBusy, 'status')
      return
    }
    openProviderForm(initial?.provider ?? '', initial?.baseUrl ?? '', initial?.apiKey ?? '', initial?.protocol)
  }

  function editProvider(group: ProviderGroup): void {
    if (active !== null) return renderer.notify(copy().view.switchWhileBusy, 'status')
    if (hasModelEnvOverride()) return setError(copy().view.modelPinned)
    const protocol = providers.find(item => sameProvider(item, group))?.protocol ?? group.profiles[0]?.protocol
    openProviderForm(group.name, group.baseUrl, group.apiKey, protocol, false, group)
  }

  async function applyDeletionState(revision: DeletionRevision): Promise<void> {
    providers = revision.providers
    modelProfiles = revision.profiles
    activeProfile = revision.active
    baseProfile = revision.base
    if (revision.clearOverride) sessionOverride = null
    modelName = activeProfile.model
    if (revision.deactivated) {
      set({ type: 'status', status: { model: modelName } })
      await refreshEffortLevels()
      set({ type: 'effort', effort })
    }
  }

  async function requestDeleteProvider(group: ProviderGroup): Promise<void> {
    const picker = copy().picker
    const activeInGroup =
      activeProfile.baseUrl.length > 0 &&
      activeProfile.model.length > 0 &&
      sameProvider({ name: activeProfile.provider, baseUrl: activeProfile.baseUrl }, group)
    if (activeInGroup && hasModelEnvOverride()) {
      actionMenu = null
      providerMessage = copy().view.modelPinned
      providerModal()
      return
    }
    const lines = [
      picker.deleteProviderSummary(
        group.name,
        group.baseUrl,
        group.profiles.length,
        group.profiles.map((profile) => profile.model).join(copy().common.listSeparator),
      ),
      picker.deleteProviderKeyWarning,
      ...(activeInGroup ? [picker.deleteProviderActiveWarning] : []),
    ]
    const confirmed = await confirmDanger(
      picker.deleteProviderTitle(group.name),
      lines,
      picker.deleteProviderAction(group.name),
    )
    if (!confirmed) {
      if (providerOpen && !choosingModel) actionMenuModal()
      return
    }
    await deleteProvider(group)
  }

  async function deleteProvider(group: ProviderGroup): Promise<void> {
    if (deletingSelection) return
    deletingSelection = true
    const picker = copy().picker
    const modelCount = group.profiles.length
    const revision = deleteProviderRevision(
      { providers, profiles: modelProfiles, active: activeProfile, base: baseProfile, sessionOverride },
      { name: group.name, baseUrl: group.baseUrl },
    )
    try {
      try {
        await persistDeletion(settings, revision, AbortSignal.timeout(15_000))
      } catch (error) {
        actionMenu = null
        await openProviderPicker(picker.deleteProviderFailed(group.name, messageOf(error)))
        return
      }
      actionMenu = null
      await applyDeletionState(revision)
      await openProviderPicker(
        picker.deleteProviderDeleted(group.name, modelCount, revision.deactivated),
      )
    } finally {
      deletingSelection = false
    }
  }

  function requestDeleteModel(profile: ModelProfile): void {
    const current =
      activeProfile.baseUrl.length > 0 &&
      activeProfile.model.length > 0 &&
      sameModelProfile(profile, activeProfile)
    if (current && hasModelEnvOverride()) {
      actionMenu = null
      catalogMessage = copy().view.modelPinned
      modelModal()
      return
    }
    confirmingModelDelete = profile
    modelDeleteConfirmModal(profile)
  }

  async function deleteModel(profile: ModelProfile): Promise<void> {
    if (deletingSelection) return
    deletingSelection = true
    const picker = copy().picker
    const revision = deleteModelRevision(
      { providers, profiles: modelProfiles, active: activeProfile, base: baseProfile, sessionOverride },
      { provider: profile.provider, baseUrl: profile.baseUrl, model: profile.model },
    )
    try {
      try {
        await persistDeletion(settings, revision, AbortSignal.timeout(15_000))
      } catch (error) {
        actionMenu = null
        catalogMessage = picker.deleteModelFailed(profileLabel(profile), messageOf(error))
        modelModal()
        return
      }
      actionMenu = null
      confirmingModelDelete = null
      await applyDeletionState(revision)
      if (modelScope !== null) {
        const previousScope = modelScope
        modelScope = knownProviders().find((group) => sameProvider(group, previousScope)) ?? null
      }
      modelChoices = modelScope === null ? knownModelProfiles() : [...modelScope.profiles]
      catalogMessage = picker.deleteModelDeleted(profileLabel(profile), revision.deactivated)
      modelModal()
    } finally {
      deletingSelection = false
    }
  }

  function chooseActionMenu(index: number): void {
    if (actionMenu === null) return
    const selected = clampSelect(index, 2)
    const menu = actionMenu
    if (menu.kind === 'provider') {
      if (selected === 0) {
        actionMenu = null
        actionMenuIndex = 0
        closePicker()
        editProvider(menu.group)
        return
      }
      void requestDeleteProvider(menu.group)
      return
    }
    if (selected === 0) {
      actionMenu = null
      actionMenuIndex = 0
      closePicker()
      void switchToProfile(menu.profile)
      return
    }
    requestDeleteModel(menu.profile)
  }

  async function refreshCatalog(group: ProviderGroup): Promise<void> {
    if (discovery) return
    const controller = new AbortController()
    discovery = controller
    catalogMessage = copy().setup.waiting
    modelModal()
    try {
      const models = await discoverModels(group.baseUrl, group.apiKey, controller.signal)
      if (controller.signal.aborted) return
      if (models.length > 0) {
        const protocol = providers.find(item => sameProvider(item, group))?.protocol ?? group.profiles[0]?.protocol ?? DEFAULT_MODEL_PROTOCOL
        await storeProvider({ name: group.name, baseUrl: group.baseUrl, apiKey: group.apiKey, protocol, models })
        if (controller.signal.aborted) return
        modelScope = knownProviders().find(item => sameProvider(item, group)) ?? group
        modelChoices = [...modelScope.profiles]
        modelFilter = ''
        providerIndex = 0
      }
      catalogMessage = models.length ? copy().picker.refreshOk(models.length) : copy().picker.refreshFailed
    } catch (error) {
      if (!controller.signal.aborted) catalogMessage = copy().picker.saveProviderFailed(messageOf(error))
    } finally {
      if (discovery === controller) {
        discovery = null
        modelModal()
      }
    }
  }

  function chooseProvider(index: number): void {
    if (discovery) return
    if (choosingModel) {
      const choices = modelPickerOptions()
      const selected = clampSelect(index, choices.length)
      const choice = choices[selected]
      if (choice === undefined) return
      if (choice.kind === 'scope') return openModels(choice.group)
      if (choice.kind === 'refresh') return void refreshCatalog(choice.group)
      if (choice.kind === 'profile') {
        openModelActionMenu(choice.profile, selected)
        return
      }
      if (choice.kind === 'new') {
        closePicker()
        void addModelWithTemplate(choice.template, choice.model)
        return
      }
      if (choice.kind === 'providers') {
        providerOpen = false
        choosingModel = false
        modelScope = null
        set({ type: 'modal', modal: null })
        void openProviderPicker()
        return
      }
      closePicker()
      void connectFlow()
      return
    }

    const selected = clampSelect(index, providerChoices.length)
    const choice = providerChoices[selected]
    if (choice === undefined) return
    if (choice.kind === 'group') {
      openProviderActionMenu(choice.group, selected)
      return
    }
    closePicker()
    if (choice.kind === 'preset') {
      const preset = choice.preset
      void connectFlow({
        provider: preset.label,
        baseUrl: preset.baseUrl,
        ...(preset.protocol === undefined ? {} : { protocol: preset.protocol }),
      })
      return
    }
    void connectFlow()
  }

  function handleProviderKey(key: Key, forceCancel = false): void {
    if (deletingSelection) return
    if (confirmingModelDelete !== null) {
      if (cancels(key, forceCancel)) {
        confirmingModelDelete = null
        actionMenuModal()
        return
      }
      if (key.type === 'enter') {
        const profile = confirmingModelDelete
        confirmingModelDelete = null
        void deleteModel(profile)
      }
      return
    }
    if (actionMenu !== null) {
      if (cancels(key, forceCancel)) {
        actionMenu = null
        actionMenuIndex = 0
        if (choosingModel) modelModal()
        else providerModal()
        return
      }
      if (key.type === 'up' || key.type === 'down' || key.type === 'wheel') {
        actionMenuIndex = moveSelect(
          actionMenuIndex,
          (key.type === 'wheel' ? key.direction : key.type) === 'up' ? -1 : 1,
          2,
        )
        actionMenuModal()
        return
      }
      if (key.type === 'enter') chooseActionMenu(actionMenuIndex)
      return
    }
    if (cancels(key, forceCancel)) {
      if (choosingModel && modelScope !== null) {
        discovery?.abort()
        discovery = null
        openModels()
        return
      }
      retryText = null
      retryImages = []
      closePicker()
      return
    }
    if (discovery) return
    if (choosingModel && (key.type === 'text' || key.type === 'backspace')) {
      catalogMessage = ''
      modelFilter = key.type === 'text' ? modelFilter + key.text : modelFilter.slice(0, -1)
      providerIndex = 0
      providerModal()
      return
    }
    if (key.type === 'up' || key.type === 'down' || key.type === 'wheel') {
      providerIndex = moveSelect(
        providerIndex,
        (key.type === 'wheel' ? key.direction : key.type) === 'up' ? -1 : 1,
        state.modal?.selectCount ?? 0,
      )
      providerModal()
      return
    }
    if (key.type === 'enter') chooseProvider(providerIndex)
  }

  function saveSetting(patch: Partial<TuiConfig>): void {
    try {
      applyTuiConfig(patch)
    } catch (error) {
      setError(copy().autocompact.saveFailed(messageOf(error)))
    }
  }

  async function saveStored(key: string, value: string): Promise<void> {
    try {
      await settings.call('set', { key, value })
      settingsValues[key] = value
    } catch (error) {
      setError(copy().autocompact.saveFailed(messageOf(error)))
    }
  }

  async function cycleSetting(item: SettingItem, delta: number): Promise<void> {
    if (item.kind === 'boolean') {
      if (item.key === 'notify') {
        saveSetting({ notify: tuiConfig.notify === 'on' ? 'off' : 'on' })
      } else if (item.key === 'copyOnSelect') {
        saveSetting({ copyOnSelect: tuiConfig.copyOnSelect === 'on' ? 'off' : 'on' })
      } else if (item.key === 'scrollOnSend') {
        saveSetting({ scrollOnSend: tuiConfig.scrollOnSend === 'on' ? 'off' : 'on' })
      } else {
        await saveStored(item.key, settingValue(item) === 'on' ? 'off' : 'on')
      }
      settingsModal()
      return
    }

    if (item.kind === 'choice') {
      const values = item.values ?? []
      if (values.length === 0) return
      const current = values.indexOf(settingValue(item))
      const next = values[(current + delta + values.length) % values.length] ?? values[0] ?? ''
      if (item.key === 'theme' && next.length > 0) {
        saveSetting({ theme: next })
        settingsModal()
        return
      }
      if (item.key === 'language' && (next === 'en' || next === 'zh-CN')) {
        saveSetting({ language: next })
        settingsModal()
        return
      }
      if (item.key === 'suggestionLimit') {
        saveSetting({ suggestionLimit: Number(next) })
        settingsModal()
        return
      }
      if (item.key === 'panelHeight') {
        saveSetting({ panelHeight: Number(next) })
        settingsModal()
        return
      }
      if (item.key === 'scrollbar') {
        saveSetting({ scrollbar: next as TuiConfig['scrollbar'] })
        settingsModal()
        return
      }
      await saveStored(item.key, next)
      settingsModal()
    }
  }

  async function activateSetting(): Promise<void> {
    const item = settingsVisibleItems()[settingsIndex]
    if (item === undefined) return

    if (item.kind === 'boolean' || item.kind === 'choice') {
      await cycleSetting(item, 1)
      return
    }

    const value = settingValue(item)
    settingsEdit = {
      key: item.key,
      input: createInlineInput(value, value.length, item.kind === 'secret'),
    }
    settingsModal()
  }

  function handleSettingsKey(key: Key, forceCancel = false): void {
    if (settingsEdit !== null) {
      if (cancels(key, forceCancel)) {
        settingsEdit = null
        settingsModal()
        return
      }
      if (key.type === 'escape' || key.type === 'ctrl-c') return
      const edit = settingsEdit
      const result = inlineInputKey(edit.input, key)
      if (result.cancel === true) {
        settingsEdit = null
        settingsModal()
        return
      }
      if (result.submit !== undefined) {
        settingsEdit = null
        void saveStored(edit.key, result.submit).then(() => {
          if (settingsOpen) settingsModal()
        })
        return
      }
      settingsEdit = { key: edit.key, input: result.input }
      settingsModal()
      return
    }

    if (cancels(key, forceCancel) && settingsFocus !== 'search') {
      closeSettings()
      return
    }

    if (settingsFocus === 'search') {
      if (cancels(key, forceCancel)) {
        settingsFocus = settingsFocusBeforeSearch
      } else if (key.type === 'up') {
        settingsFocus = 'tabs'
      } else if (key.type === 'down' || key.type === 'enter') {
        settingsFocus = 'content'
      } else if (key.type === 'backspace') {
        settingsSearch = settingsSearch.slice(0, -1)
        settingsIndex = 0
      } else if (key.type === 'text') {
        settingsSearch += key.text
        settingsIndex = 0
      } else {
        return
      }
      settingsModal()
      return
    }

    const tabCount = settingsTabs().length
    if (settingsFocus === 'tabs') {
      if (key.type === 'text' && key.text === '/') {
        settingsFocusBeforeSearch = 'tabs'
        settingsFocus = 'search'
        settingsModal()
        return
      }
      if (key.type === 'left') {
        settingsTab = (settingsTab + tabCount - 1) % tabCount
        settingsIndex = 0
        settingsModal()
        return
      }
      if (key.type === 'right') {
        settingsTab = (settingsTab + 1) % tabCount
        settingsIndex = 0
        settingsModal()
        return
      }
      if (key.type === 'down') {
        settingsFocusBeforeSearch = 'tabs'
        settingsFocus = 'search'
        settingsModal()
        return
      }
      if (key.type === 'enter' || key.type === 'shift-tab') {
        settingsFocus = 'content'
        settingsModal()
      }
      return
    }

    if (key.type === 'shift-tab') {
      settingsFocus = 'tabs'
      settingsModal()
      return
    }

    if (key.type === 'text' && key.text === '/') {
      settingsFocusBeforeSearch = 'content'
      settingsFocus = 'search'
      settingsModal()
      return
    }

    const items = settingsVisibleItems()
    if (key.type === 'up') {
      if (settingsIndex === 0) {
        settingsFocusBeforeSearch = 'content'
        settingsFocus = 'search'
        settingsModal()
        return
      }
      settingsIndex = clampSelect(settingsIndex - 1, items.length)
      settingsModal()
      return
    }

    if (key.type === 'down') {
      settingsIndex = clampSelect(settingsIndex + 1, items.length)
      settingsModal()
      return
    }

    const item = items[settingsIndex]
    if (item === undefined) return

    if (item.kind === 'text' || item.kind === 'secret') {
      const value = settingValue(item)
      const mask = item.kind === 'secret'
      if (key.type === 'text') {
        const started = createInlineInput('', 0, mask)
        const result = inlineInputKey(started, key)
        settingsEdit = { key: item.key, input: result.input }
        settingsModal()
        return
      }
      if (key.type === 'enter' || key.type === 'right' || key.type === 'left') {
        settingsEdit = {
          key: item.key,
          input: createInlineInput(value, key.type === 'left' ? 0 : value.length, mask),
        }
        settingsModal()
      }
      return
    }

    if (key.type === 'left') void cycleSetting(item, -1)
    if (key.type === 'right' || key.type === 'enter') void activateSetting()
  }

  async function selectStatusValue(target: 'mode' | 'effort'): Promise<void> {
    const permission = target === 'mode'
    const current = permission ? mode : effort ?? 'off'
    const values = permission ? modes : ['off', ...effortLevels]
    const label = permission
      ? copy().picker.permissions
      : copy().picker.reasoning
    const options = [current, ...values.filter(value => value !== current)]
    try {
      const choice = await chooseOption(`${label} · ${current}`, options, '')
      if (choice === null || choice === current || !values.includes(choice)) return
      if (permission) await applyMode(choice)
      else if (choice === 'off' || isEffortLevel(choice)) await saveEffort(choice === 'off' ? null : choice, false)
    } catch (error) {
      setError(
        `${label}${copy().common.labelSeparator}${messageOf(error)} · /${target}`,
      )
    }
  }

  async function cycleMode(): Promise<void> {
    const index = modes.indexOf(mode)
    const next = modes[(index + 1) % modes.length] ?? mode

    try {
      await applyMode(next)
    } catch (error) {
      set({ type: 'system', text: messageOf(error) })
    }
  }

  async function applyMode(next: string): Promise<void> {
    const wasWorkflow = planModeActive
    const switched = (await modeClient.call('set', { name: next })) as ModeSetResult
    mode = switched.mode.name
    planModeActive = switched.mode.isPlan
    if (planModeActive && !wasWorkflow) {
      workflow.begin()
    }
    if (!planModeActive) workflow.stop()
    set({ type: 'status', status: { mode } })
  }

  async function saveEffort(
    value: EffortLevel | null,
    announce = true,
  ): Promise<void> {
    try {
      await settings.call('set', { key: 'model.effort', value: value ?? '' })
      effort = value
      set({ type: 'effort', effort })
      if (announce) {
        renderer.notify(value === null ? copy().view.effortOff : copy().view.effortSet(value), 'status')
      }
    } catch (error) {
      setError(copy().autocompact.saveFailed(messageOf(error)))
    }
  }

  async function modelContextWindow(): Promise<number> {
    try {
      const info = (await model.call('describe', {})) as { contextWindow?: unknown } | null
      return info !== null && typeof info.contextWindow === 'number' && info.contextWindow > 0
        ? Math.floor(info.contextWindow)
        : 0
    } catch {
      // 旧模型插件没有 describe；窗口未知时百分比模式会被明确拒绝
      return 0
    }
  }

  async function contextReport(windowArg?: number): Promise<ContextReport> {
    const window = windowArg ?? (await modelContextWindow())
    const counts: Record<string, number> = {
      user: 0,
      assistant: 0,
      thinking: 0,
      tool: 0,
      system: 0,
    }
    for (const message of state.messages) {
      counts[message.role] = (counts[message.role] ?? 0) + estimateTokens(message.text)
    }

    let stored: Record<string, string> = {}
    let settingsWarning = false
    try {
      stored = (await settings.call('all', {})) as Record<string, string>
    } catch {
      settingsWarning = true
    }

    const rawPercent = Number(stored['autocompact.percent'] ?? '80')
    const rawTokens = Number(stored['autocompact.tokens'] ?? '100000')
    const mode = stored['autocompact.mode']
    const report = buildContextReport(
      {
        pct: state.contextPct,
        window,
        sessionInput,
        sessionOutput,
        estimates: counts,
        autocompact: {
          mode: mode === 'tokens' ? 'tokens' : mode === 'off' ? 'off' : 'percent',
          percent: Number.isFinite(rawPercent) ? rawPercent : 80,
          tokens: Number.isFinite(rawTokens) ? rawTokens : 100000,
        },
      },
      tuiConfig.language,
    )

    return settingsWarning
      ? {
          occupancy: [...report.occupancy, copy().autocompact.settingsReadFailed],
          details: report.details,
        }
      : report
  }

  async function handleAutocompact(arg: string): Promise<void> {
    const c = copy().autocompact
    const stored = (await settings.call('all', {})) as Record<string, string>
    const window = await modelContextWindow()

    if (arg.length === 0) {
      const mode = stored['autocompact.mode'] ?? 'percent'
      if (mode === 'percent') {
        const percent = Number(stored['autocompact.percent'] ?? '80')
        set({
          type: 'system',
          text:
            window > 0
              ? c.context(percent, window)
              : c.noWindow(percent),
        })
      } else if (mode === 'tokens') {
        set({
          type: 'system',
          text: c.tokens(stored['autocompact.tokens'] ?? '100000'),
        })
      } else {
        set({ type: 'system', text: c.off })
      }
      return
    }

    const normalized = arg.trim().toLowerCase()
    if (normalized === 'off') {
      await settings.call('set', { key: 'autocompact.mode', value: 'off' })
      set({ type: 'context.threshold', compactionPct: null })
      set({ type: 'system', text: c.disabled })
      return
    }

    const percentMatch =
      /^(\d+)%$/.exec(normalized) ?? /^percent\s+(\d+)$/.exec(normalized)
    if (percentMatch !== null) {
      const percent = Number(percentMatch[1])
      if (!Number.isFinite(percent) || percent <= 0 || percent >= 100) {
        setError(c.percentRange)
        return
      }
      if (window <= 0) {
        set({
          type: 'system',
          text: c.noPercentWindow,
        })
        return
      }
      await settings.call('set', { key: 'autocompact.mode', value: 'percent' })
      await settings.call('set', { key: 'autocompact.percent', value: String(percent) })
      set({ type: 'context.threshold', compactionPct: percent })
      set({ type: 'system', text: c.percentSet(percent) })
      return
    }

    const tokenMatch = /^(\d+)$/.exec(normalized) ?? /^tokens?\s+(\d+)$/.exec(normalized)
    if (tokenMatch !== null) {
      const tokens = Number(tokenMatch[1])
      if (!Number.isFinite(tokens) || tokens <= 0) {
        setError(c.tokenPositive)
        return
      }
      await settings.call('set', { key: 'autocompact.mode', value: 'tokens' })
      await settings.call('set', { key: 'autocompact.tokens', value: String(tokens) })
      set({
        type: 'context.threshold',
        compactionPct: window > 0 ? (tokens / window) * 100 : null,
      })
      set({ type: 'system', text: c.tokenSet(tokens) })
      return
    }

    set({
      type: 'system',
      text: c.usage,
    })
  }


  async function doctorReport(): Promise<string[]> {
    const c = copy().doctor
    const lines: string[] = []
    const stored = (await settings.call('all', {})) as Record<string, string>

    try {
      const plugins = await pluginStatus()
      const failed = plugins.filter((plugin) => plugin.state !== 'active')
      lines.push(
        failed.length === 0
          ? c.pluginsActive(plugins.length)
          : c.pluginsFailed(
              failed
                .map((plugin) => `${plugin.name} ${plugin.state}`)
                .join(copy().common.listSeparator),
            ),
      )
    } catch (error) {
      lines.push(c.pluginsUnavailable(messageOf(error)))
    }

    const baseUrl = activeProfile.baseUrl
    const configuredModel =
      activeProfile.provider.length > 0
        ? profileLabel(activeProfile)
        : activeProfile.model
    if (baseUrl.length > 0 && activeProfile.model.length > 0 && activeProfile.apiKey.length > 0) {
      lines.push(c.modelConfigured(configuredModel, baseUrl))
    } else {
      lines.push(c.modelIncomplete)
    }
    lines.push(
      activeProfile.verified
        ? c.modelVerified
        : c.modelUnverified,
    )

    lines.push(
      isTrusted(process.cwd())
        ? c.directoryTrusted
        : c.directoryUntrusted,
    )

    const home = xationHome()
    const hooks = [path.join(home, 'hooks.json'), path.join(process.cwd(), '.xation', 'hooks.json')]
    lines.push(
      hooks.some((file) => fs.existsSync(file)) ? c.hooksPresent : c.hooksMissing,
    )
    const mcp = path.join(home, 'mcp.json')
    lines.push(fs.existsSync(mcp) ? c.mcpPresent : c.mcpMissing)

    const sessions = process.env['XATION_SESSION_DIR'] ?? path.join(home, 'sessions')
    lines.push(
      fs.existsSync(sessions)
        ? c.sessionDirectory(sessions)
        : c.sessionDirectoryMissing(sessions),
    )

    const recapProvider = stored['recap.provider'] ?? 'current'
    if (recapProvider === 'endpoint') {
      const recapBase = stored['recap.baseUrl'] ?? ''
      const recapModel = stored['recap.model'] ?? ''
      lines.push(
        recapBase.length > 0 && recapModel.length > 0
          ? c.recapEndpoint(recapModel, recapBase)
          : c.recapIncomplete,
      )
    } else {
      lines.push(c.recapCurrent)
    }

    const autoMode = stored['autocompact.mode'] ?? 'percent'
    if (autoMode === 'off') {
      lines.push(c.autoOff)
    } else if (autoMode === 'tokens') {
      lines.push(c.autoTokens(stored['autocompact.tokens'] ?? '100000'))
    } else {
      const window = await modelContextWindow()
      const percent = stored['autocompact.percent'] ?? '80'
      lines.push(
        window > 0
          ? c.autoContext(percent, window)
          : c.autoNoWindow(percent),
      )
    }

    const runtime = process.execPath
    lines.push(fs.existsSync(runtime) ? c.runtimePresent(runtime) : c.runtimeMissing(runtime))
    const theme = createTheme(colorEnabled(), colors())
    return lines.map((line) => paintInfoLine(line, theme))
  }

  function selectedPlan(raw: string): string | null {
    const explicit = raw.trim()
    if (explicit.length > 0) return explicit
    const state = loadPlanState()
    if (state !== null && readPlan(state.name, undefined, tuiConfig.language) !== null) {
      return state.name
    }
    return listPlans()[0]?.name ?? null
  }

  async function enterWorkflowMode(): Promise<void> {
    const workflowMode = modeSummaries.find((entry) => entry.isPlan)
    if (workflowMode !== undefined) {
      if (!planModeActive) previousModeBeforeWorkflow = mode
      const switched = (await modeClient.call('set', { name: workflowMode.name })) as ModeSetResult
      mode = switched.mode.name
    } else {
      const info = (await policy.call('enterPlan', {})) as { mode?: unknown } | null
      mode =
        info !== null && typeof info.mode === 'string'
          ? info.mode
          : String(await policy.call('getMode', {}))
    }
    planModeActive = true
    workflow.begin()
    set({ type: 'status', status: { mode } })
  }

  async function beginWorkflowExecution(): Promise<void> {
    const info = (await policy.call('beginPlanExecution', {})) as { mode?: unknown } | null
    const nextPolicy =
      info !== null && typeof info.mode === 'string'
        ? info.mode
        : String(await policy.call('getMode', {}))
    const matched = modeSummaries.find((entry) => entry.policy === nextPolicy)
    if (matched !== undefined) {
      const switched = (await modeClient.call('set', { name: matched.name })) as ModeSetResult
      mode = switched.mode.name
    } else {
      mode = nextPolicy
    }
    planModeActive = false
    workflow.stop()
    set({ type: 'status', status: { mode } })
  }

  async function stopWorkflowMode(): Promise<void> {
    if (previousModeBeforeWorkflow.length > 0 && modeSummaries.some((entry) => entry.name === previousModeBeforeWorkflow)) {
      const switched = (await modeClient.call('set', { name: previousModeBeforeWorkflow })) as ModeSetResult
      mode = switched.mode.name
      previousModeBeforeWorkflow = ''
    } else {
      const info = (await policy.call('leavePlan', {})) as { mode?: unknown } | null
      mode =
        info !== null && typeof info.mode === 'string'
          ? info.mode
          : String(await policy.call('getMode', {}))
    }
    planModeActive = false
    workflow.stop()
    set({ type: 'status', status: { mode } })
  }

  async function handlePlanCommand(rest: string): Promise<void> {
    const pc = workflowCopy(tuiConfig.language)
    const request = parsePlanCommand(rest)

    if (request.kind === 'enter') {
      await enterWorkflowMode()
      set({ type: 'system', text: pc.enter })
      return
    }

    if (
      active !== null &&
      (request.kind === 'task' ||
        request.kind === 'new' ||
        request.kind === 'approve' ||
        request.kind === 'resume' ||
        request.kind === 'stop')
    ) {
      set({ type: 'system', text: copy().view.busy })
      return
    }

    if (request.kind === 'task') {
      await enterWorkflowMode()
      workflow.ensureName()
      await runTurn(request.value)
      return
    }

    if (request.kind === 'new') {
      await enterWorkflowMode()
      workflow.ensureName()
      if (request.value.length > 0) {
        await runTurn(request.value)
      } else {
        set({ type: 'system', text: pc.enter })
      }
      return
    }

    if (request.kind === 'list') {
      const plans = listPlans()
      if (plans.length === 0) {
        set({ type: 'system', text: copy().command.outlineNoPlans })
        return
      }
      set({
        type: 'system',
        text: plans
          .map((entry) =>
            pc.listEntry(entry.name, entry.status, new Date(entry.at).toISOString()),
          )
          .join('\n'),
      })
      return
    }

    if (request.kind === 'status') {
      const saved = loadPlanState()
      if (saved === null || readPlan(saved.name, undefined, tuiConfig.language) === null) {
        clearPlanState()
        set({ type: 'system', text: pc.noActive })
        return
      }
      set({ type: 'system', text: pc.status(saved.name, saved.status, mode) })
      return
    }

    if (request.kind === 'show') {
      const name = selectedPlan(request.value)
      if (name === null) {
        set({ type: 'system', text: pc.noActive })
        return
      }
      const body = readPlan(name, undefined, tuiConfig.language)
      if (body === null) {
        setError(pc.noPlan(name))
        return
      }
      set({ type: 'system', text: body })
      return
    }

    if (request.kind === 'approve' || request.kind === 'resume') {
      const name = selectedPlan(request.value)
      if (name === null) {
        set({ type: 'system', text: pc.noActive })
        return
      }
      const body = readPlan(name, undefined, tuiConfig.language)
      if (body === null) {
        setError(pc.noPlan(name))
        return
      }

      workflow.activate(name)
      await beginWorkflowExecution()
      savePlanState({
        name,
        status: 'active',
        updatedAt: Date.now(),
      })
      set({
        type: 'system',
        text: request.kind === 'approve' ? pc.approved(name) : pc.resumed(name),
      })
      await runTurn(
        pc.executionPrompt(name, body, request.kind === 'resume'),
        pc.executionLabel(name),
      )
      return
    }

    if (request.kind === 'stop') {
      await stopWorkflowMode()
      set({ type: 'system', text: pc.stopped(mode) })
      return
    }

    if (request.kind === 'done') {
      const name = selectedPlan(request.value)
      if (name === null) {
        set({ type: 'system', text: pc.noActive })
        return
      }
      if (readPlan(name, undefined, tuiConfig.language) === null) {
        setError(pc.noPlan(name))
        return
      }
      savePlanState({
        name,
        status: 'done',
        updatedAt: Date.now(),
      })
      renderer.notify(pc.done(name), 'tree')
      return
    }

    if (request.kind === 'delete') {
      if (request.value.length === 0) {
        set({ type: 'system', text: pc.deleteUsage })
        return
      }
      if (!deletePlan(request.value, undefined, tuiConfig.language)) {
        setError(pc.noPlan(request.value))
        return
      }
      renderer.notify(pc.deleted(request.value), 'tree')
      return
    }
  }

  function handleAttach(rest: string): void {
    const language = tuiConfig.language
    if (rest.trim().length === 0) {
      set({ type: 'system', text: attachmentUsage(language) })
      return
    }
    try {
      const loaded = attachments.add(
        rest,
        process.env['XATION_WORKSPACE'] ?? process.cwd(),
        language,
      )
      renderer.notify(attachedNotice(language, loaded), 'input')
    } catch (error) {
      setError(messageOf(error))
    }
  }

  function handleDetach(rest: string): void {
    const language = tuiConfig.language
    if (attachments.count === 0) {
      renderer.notify(noAttachmentsNotice(language), 'input')
      return
    }
    const arg = rest.trim()
    if (arg.length === 0 || arg.toLowerCase() === 'all') {
      const removed = attachments.clear()
      renderer.notify(detachedAllNotice(language, removed.length), 'input')
      return
    }
    const index = Number(arg)
    const removed = attachments.remove(index)
    if (removed === null) {
      setError(invalidAttachmentIndexNotice(language, arg))
      return
    }
    renderer.notify(detachedOneNotice(language, removed.image.name ?? removed.image.mimeType), 'input')
  }

  async function sendTurnWithImages(text: string): Promise<void> {
    const images = attachments.take()
    appendHistory(text)
    await runTurn(text, text, images)
  }

  async function submit(text: string): Promise<void> {
    if (modelSwitch && !(await modelSwitch)) {
      editor = { ...editor, text, cursor: text.length }
      set({ type: 'input', text })
      set({ type: 'cursor', cursor: text.length })
      return
    }
    cancelIdleRecap()


    if (text === '/attach' || text.startsWith('/attach ')) {
      handleAttach(text.slice('/attach'.length).trim())
      return
    }

    if (text === '/detach' || text.startsWith('/detach ')) {
      handleDetach(text.slice('/detach'.length).trim())
      return
    }

    if (text === '/transcript') {
      set({ type: 'transcript', open: !state.transcript })
      return
    }

    if (text === '/tui' || text.startsWith('/tui ')) {
      const arg = text.slice('/tui'.length).trim()
      const current = state.mode === 'fullscreen' ? 'fullscreen' : 'classic'

      if (arg.length === 0) {
        set({ type: 'system', text: copy().view.current(current) })
        return
      }

      if (arg === 'fullscreen') {
        set({ type: 'mode', mode: 'fullscreen' })
        set({ type: 'scroll', scroll: 0 })
        set({ type: 'unread', unread: 0 })
        writeMode('fullscreen')
        return
      }

      if (arg === 'default' || arg === 'classic' || arg === 'inline') {
        set({ type: 'mode', mode: 'inline' })
        set({ type: 'scroll', scroll: 0 })
        set({ type: 'unread', unread: 0 })
        writeMode('inline')
        return
      }

      setError(copy().view.unknown(arg))
      return
    }

    if (text === '/config' || text === '/settings') {
      await openSettings()
      return
    }

    if (text === WORKFLOW_COMMAND || text.startsWith(`${WORKFLOW_COMMAND} `)) {
      try {
        await handlePlanCommand(text.slice(WORKFLOW_COMMAND.length).trim())
      } catch (error) {
        setError(messageOf(error))
      }
      return
    }

    if (text === '/rewind') {
      await openRewind()
      return
    }

    if (text === '/sessions' || text === '/resume') {
      await openSessions()
      return
    }

    if (text.startsWith('/resume ')) {
      const arg = text.slice('/resume'.length).trim()
      if (arg.length === 0) await openSessions()
      else if (arg === 'latest') await resumeSession({ latest: true })
      else await resumeSession({ sessionId: arg })
      return
    }

    if (text === '/init') {
      set({
        type: 'system',
        text: initProjectMemory(
          process.env['XATION_WORKSPACE'] ?? process.cwd(),
          tuiConfig.language,
        ),
      })
      return
    }

    if (text === '/storage') {
      await showStorage()
      return
    }

    if (text === '/convert' || text.startsWith('/convert ')) {
      await handleConvertCommand(text.slice('/convert'.length).trim())
      return
    }

    if (text === '/cd' || text.startsWith('/cd ')) {
      const target = text.slice('/cd'.length).trim()
      if (target.length === 0) {
        set({
          type: 'system',
          text: copy().view.currentWorkspace(
            process.env['XATION_WORKSPACE'] ?? process.cwd(),
          ),
        })
        return
      }
      const result = await switchWorkspace(target, tuiConfig.language)
      if (result.ok) renderer.notify(result.message, 'status')
      else setError(result.message)
      if (result.ok && result.workspace !== undefined) {
        set({ type: 'cwd', text: result.workspace })
      }
      return
    }

    if (text === '/status') {
      await openStatus(0)
      return
    }

    if (text === '/mcp') {
      await openMcp()
      return
    }

    if (text === '/clear' || text.startsWith('/clear ')) {
      if (active !== null) {
        set({ type: 'system', text: copy().view.busySession })
        return
      }
      const explicit = text.slice('/clear'.length).trim()
      if (explicit.length > 0) await doClear(explicit)
      else await openStorageChoice({ type: 'clear' })
      return
    }

    if (text === '/compact') {
      if (active !== null) {
        set({ type: 'system', text: copy().view.busyCompact })
        return
      }
      const controller = new AbortController()
      active = controller
      const { signal } = controller
      try {
        set({ type: 'scroll', scroll: 0 })
        showCompaction({ phase: 'running' })
        const result = (await loop.call('compact', {}, { signal, timeoutMs: 25_000 })) as {
          dropped: number
          messages: number
          summarized: boolean
        }
        signal.throwIfAborted()
        if (result.dropped === 0) {
          showCompaction({ phase: 'done', text: copy().command.compactNothing })
          return
        }
        const records = (await loop.call('history', {}, { signal, timeoutMs: 5000 })) as SessionRecord[]
        signal.throwIfAborted()
        set({ type: 'history', messages: buildHistoryMessages(records, tuiConfig.language, formatWorked) })
        set({ type: 'usage', inputTokens: 0, outputTokens: 0, contextWindow: 0, sessionTokens: state.sessionTokens })
        showCompaction({
          phase: result.summarized ? 'done' : 'failed',
          text: result.summarized
            ? copy().command.compactSummarized(result.dropped, result.messages)
            : copy().command.compactDropped(result.dropped, result.messages),
        })
      } catch (error) {
        if (signal.aborted) showCompaction({ phase: 'interrupted' })
        else showCompaction({ phase: 'failed', text: copy().view.failed(messageOf(error)) })
      } finally {
        active = null
        scheduleIdleRecap()
      }
      return
    }

    if (text === '/recap') {
      if (active !== null) {
        set({ type: 'system', text: copy().view.busyRecap })
        return
      }
      try {
        const recap = await generateRecapText(tuiConfig.language)
        if (recap === null) {
          set({ type: 'system', text: copy().view.noRecap })
          return
        }
        const info = (await loop.call('sessionInfo', {})) as {
          id?: string
          messages?: number
        }
        if ((info.id ?? '').length > 0) {
          saveRecap(xationHome(), info.id ?? '', info.messages ?? 0, recap)
        }
        set({ type: 'system', text: copy().view.recap(recap) })
      } catch (error) {
        setError(copy().view.recapFailed(messageOf(error)))
      }
      return
    }

    if (text === '/doctor') {
      const lines = await doctorReport()
      set({ type: 'system', text: lines.join('\n') })
      return
    }

    if (text === '/autocompact' || text.startsWith('/autocompact ')) {
      await handleAutocompact(text.slice('/autocompact'.length).trim())
      return
    }

    if (text === '/provider') {
      await openProviderPicker()
      return
    }

    if (text.startsWith('/provider ')) {
      const arg = text.slice('/provider'.length).trim()
      if (arg === 'add' || arg.startsWith('add ')) {
        const provider = arg.slice('add'.length).trim()
        if (provider.length === 0) await connectFlow()
        else await connectFlow({ provider })
        return
      }

      const group = findProviderGroup(
        knownProviders(),
        arg,
      )
      if (group !== null) {
        editProvider(group)
        return
      }

      try {
        const presets = (await setup.call('presets', {
          language: tuiConfig.language,
        })) as Preset[]
        const preset = (Array.isArray(presets) ? presets : []).find(
          (entry) => entry.id === arg || entry.label === arg,
        )
        if (preset === undefined) {
          setError(copy().view.providerUnknown(arg))
          return
        }
        await connectFlow({
          provider: preset.label,
          baseUrl: preset.baseUrl,
          ...(preset.protocol === undefined ? {} : { protocol: preset.protocol }),
        })
      } catch (error) {
        setError(copy().view.readProvidersFailed(messageOf(error)))
      }
      return
    }

    if (text === '/connect') {
      await connectFlow()
      return
    }

    if (text.startsWith('/connect ')) {
      const provider = text.slice('/connect'.length).trim()
      if (provider.length === 0) await connectFlow()
      else await connectFlow({ provider })
      return
    }

    if (text === '/setup') {
      await beginSetup()
      return
    }

    if (text === '/context') {
      await openContext()
      return
    }

    if (text === '/usage') {
      if (!(await runtime.available('usage-calendar'))) {
        set({ type: 'system', text: terminalCopy(tuiConfig.language).usage.pluginMissing })
        return
      }
      await usage.open(state.scroll)
      return
    }

    if (text === '/model' || text === '/models') {
      openModels()
      return
    }

    if (text.startsWith('/model ') || text.startsWith('/models ')) {
      const arg = text.slice(text.indexOf(' ')).trim()
      if (arg.startsWith('--session') || arg === 'session' || arg.startsWith('session ')) {
        if (active !== null) {
          set({ type: 'system', text: copy().view.switchWhileBusy })
          return
        }
        try {
          const output = await runSessionModelCommand(arg, copy())
          if (output !== null) set({ type: 'system', text: output })
          set({ type: 'status', status: { model: modelName, mode } })
          set({ type: 'effort', effort })
        } catch (error) {
          setError(messageOf(error))
        }
        return
      }
      if (arg === 'protocol') {
        set({
          type: 'system',
          text: copy().command.currentProtocol(activeProfile.protocol),
        })
        return
      }
      if (arg.startsWith('protocol ')) {
        await changeModelProtocol(arg.slice('protocol'.length).trim())
        return
      }
      if (arg.length === 0) return
      await chooseModelByText(arg)
      return
    }

    if (text === '/mode') {
      const choice = await chooseOption(copy().view.currentMode(mode), modes, text)
      if (choice === null) return
      try {
        await applyMode(choice)
      } catch (error) {
        setError(messageOf(error))
      }
      return
    }

    if (text === '/effort' || text.startsWith('/effort ')) {
      const arg = text.slice('/effort'.length).trim()
      if (arg.length === 0) {
        const effortOptions = effortLevels.join(' / ') || copy().view.noEffortOptions
        const choice = await chooseOption(
          copy().view.currentEffort(effort ?? 'off', effortOptions),
          ['off', ...effortLevels],
          text,
        )
        if (choice === null) return
        await saveEffort(choice === 'off' ? null : (choice as EffortLevel))
        return
      }
      if (arg === 'off') {
        await saveEffort(null)
        return
      }
      if (!isEffortLevel(arg)) {
        setError(copy().view.effortUnknown(arg, EFFORT_LEVELS.join('|')))
        return
      }
      if (!effortLevels.includes(arg)) {
        const effortOptions = effortLevels.join(' / ') || copy().view.noEffortOptions
        set({
          type: 'system',
          text: copy().view.effortUnsupported(arg, effortOptions),
        })
        return
      }
      await saveEffort(arg)
      return
    }

    if (text === '/plugins') {
      await openPlugins()
      return
    }

    if (text === '/copy') {
      const answer = lastAnswer.trim()
      const c = copy()
      if (answer.length === 0) {
        set({ type: 'system', text: c.command.copyNothing })
        return
      }
      const segments = extractCopySegments(answer)
      if (segments.length <= 1) {
        try {
          copyText(answer, c)
          renderer.notify(c.command.copied(answer.length), 'tree')
        } catch (error) {
          setError(messageOf(error))
        }
        return
      }
      const labels = segments.map((segment) => copySegmentSummary(segment, c))
      const choice = await chooseOption(c.command.copyPickTitle, labels, '/copy')
      if (choice === null) return
      const segment = segments[Number(choice.split('.')[0]) - 1]
      if (segment === undefined) return
      try {
        copyText(segment.text, c)
        renderer.notify(
          c.command.copiedSegment(segment.index, copySegmentKindLabel(segment, c), segment.text.length),
          'tree',
        )
      } catch (error) {
        setError(messageOf(error))
      }
      return
    }

    if (text === '/export') {
      const c = copy()
      const choice = await chooseOption(
        c.command.exportPromptTitle,
        [c.command.exportToFile, c.command.exportToClipboard],
        '/export',
      )
      if (choice === null) return
      try {
        const records = (await loop.call('history', {})) as SessionRecord[]
        const body = formatSessionExport(records)
        if (choice === c.command.exportToClipboard) {
          copyText(body, c)
          renderer.notify(c.command.exportClipboardCopied(records.length, body.length), 'tree')
          return
        }
        const exportPlan = planExport('', { home: xationHome(), cwd: currentWorkspacePath() })
        writeExport(exportPlan.target, body)
        renderer.notify(c.command.exported(records.length, exportPlan.target), 'tree')
      } catch (error) {
        setError(messageOf(error))
      }
      return
    }

    if (text.startsWith('/')) {
      try {
        const output = await executeCommand(text, askApproval, confirmDanger, copy())
        if (output === null) {
          if (active !== null) {
            set({ type: 'system', text: copy().view.busy })
            return
          }
          await sendTurnWithImages(text)
          return
        }
        if (text === '/copy' && output === copy().command.copied(lastAnswer.trim().length)) {
          renderer.notify(output, 'tree')
        } else if (output.length > 0) set({ type: 'system', text: output })
        set({ type: 'status', status: { mode } })
      } catch (error) {
        setError(copy().view.failed(messageOf(error)))
      }
      return
    }

    if (active !== null) {
      set({ type: 'system', text: copy().view.busy })
      return
    }

    if (planModeActive) workflow.ensureName()
    await sendTurnWithImages(text)
  }

  function confirmTrust(): void {
    if (trustIndex !== 0) {
      shutdown()
      return
    }
    trustDirectory(process.cwd())
    set({ type: 'setup', setup: null })
    void continueStartup()
  }

  function currentSuggestions() {
    const limit = Math.max(0, (process.stdout.rows ?? 24) - 9)
    return limit > 0
      ? commandSuggestions(state.input, Number.POSITIVE_INFINITY, tuiConfig.language)
      : []
  }

  function chooseSuggestion(index: number): void {
    const list = currentSuggestions()
    const picked = list[clampSelect(index, list.length)]
    if (picked === undefined) return

    editor = { ...editor, text: picked.name, cursor: picked.name.length, historyIndex: -1 }
    set({ type: 'input', text: picked.name })
    set({ type: 'cursor', cursor: picked.name.length })
    set({ type: 'completion.index', index: 0 })
  }

  function handleListClick(hit: ListHit): void {
    if (hit.area === 'suggestion') {
      chooseSuggestion(hit.index)
      return
    }

    if (hit.area === 'modal' && storageOpen) {
      chooseStorage(hit.index)
      return
    }

    if (hit.area === 'modal' && rewindOpen) {
      chooseRewindTarget(hit.index)
      return
    }

    if (hit.area === 'modal' && rewindActionOpen) {
      const mode = REWIND_MODES[hit.index]
      if (mode !== undefined) void executeRewind(mode)
      return
    }

    if (hit.area === 'modal' && providerOpen) {
      if (confirmingModelDelete !== null) return
      if (actionMenu !== null) {
        chooseActionMenu(hit.index)
        return
      }
      chooseProvider(hit.index)
      return
    }

    if (hit.area === 'modal' && sessionsOpen) {
      chooseSession(hit.index)
      return
    }

    if (hit.area === 'modal' && statusOpen && hit.index < 3) {
      statusIndex = hit.index
      statusModal()
      return
    }

    if (hit.area === 'modal' && settingsOpen) {
      settingsEdit = null
      settingsFocus = 'content'
      settingsIndex = clampSelect(hit.index, settingsVisibleItems().length)
      void activateSetting()
      return
    }

    const setup = state.setup
    if (hit.area !== 'setup' || setup === null) return

    if (setup.phase === 'trust') {
      trustIndex = hit.index
      confirmTrust()
      return
    }
    if (setup.phase === 'provider') {
      setupPresetIndex = hit.index
      choosePreset()
      return
    }
    if (setup.phase === 'credentials') focusProviderField(hit.index)
  }

  function syncAsk(): void {
    if (askData === null) return
    set({
      type: 'ask',
      ask: {
        question: askData.question,
        options: askData.options,
        allowInput: askData.allowInput,
        secret: askData.secret,
        value: askEditor.value,
        cursor: askEditor.cursor,
        index: askIndex,
        ...(askData.keepInput ? { keepInput: true } : {}),
      },
    })
  }

  function closeAsk(): void {
    askData = null
    askEditor = createInlineInput()
    askIndex = 0
    set({ type: 'ask', ask: null })
  }

  function submitAsk(value: string): void {
    const local = localAskResolve
    localAskResolve = null
    const data = askData
    closeAsk()
    if (local !== null) {
      local(value)
      return
    }
    if (data !== null) {
      const optionIndex = data.options.indexOf(value)
      const canonical =
        data.values !== undefined && optionIndex >= 0
          ? data.values[optionIndex] ?? value
          : value
      void loop.call('answer', { id: data.id, value: canonical })
    }
  }

  function cancelAsk(): void {
    const local = localAskResolve
    localAskResolve = null
    const data = askData
    closeAsk()
    if (local !== null) {
      local(null)
      return
    }
    if (data !== null) void loop.call('answer', { id: data.id, value: copy().ask.cancelled })
  }

  function openAsk(ask: {
    readonly id: string
    readonly question: string
    readonly options: readonly string[]
    readonly values?: readonly string[]
    readonly allowInput: boolean
    readonly secret?: boolean
    readonly initial?: string
    readonly keepInput?: boolean
  }): void {
    askData = {
      id: ask.id,
      question: ask.question,
      options: ask.options,
      ...(ask.values === undefined ? {} : { values: ask.values }),
      allowInput: ask.allowInput,
      secret: ask.secret === true,
      keepInput: ask.keepInput === true,
    }
    const initial = ask.initial ?? ''
    askEditor = createInlineInput(initial, initial.length, ask.secret === true)
    askIndex = 0
    syncAsk()
  }

  function openApproval(request: ApprovalRequest): void {
    const prompt = approvalPrompt(request, tuiConfig.language)
    openAsk({
      id: request.id,
      question: prompt.question,
      options: prompt.options,
      values: prompt.values,
      allowInput: false,
    })
  }

  function promptText(question: string, initial = '', secret = false): Promise<string | null> {
    return new Promise((resolve) => {
      localAskResolve = resolve
      openAsk({
        id: '',
        question,
        options: [],
        allowInput: true,
        secret,
        initial,
      })
    })
  }

  function chooseOption(
    question: string,
    options: readonly string[],
    command = '',
  ): Promise<string | null> {
    if (command.length > 0) {
      editor = { ...editor, text: command, cursor: command.length, historyIndex: -1 }
      set({ type: 'input', text: command })
      set({ type: 'cursor', cursor: command.length })
    }
    return new Promise((resolve) => {
      localAskResolve = (value) => {
        if (!command) {
          resolve(value)
          return
        }
        editor = createEditor(editor.history)
        set({ type: 'input', text: '' })
        set({ type: 'cursor', cursor: 0 })
        resolve(value)
      }
      openAsk({ id: '', question, options, allowInput: false, keepInput: true })
    })
  }

  function handleAskHit(index: number): void {
    if (askData === null) return
    if (index < askData.options.length) {
      submitAsk(askData.options[index] ?? '')
      return
    }
    askIndex = askData.options.length
    syncAsk()
  }

  function handleAskKey(key: Key, forceCancel = false): void {
    if (askData === null) return

    if (cancels(key, forceCancel)) {
      const agentAsk = localAskResolve === null
      cancelAsk()
      if (agentAsk) active?.abort()
      return
    }
    if (key.type === 'escape' || key.type === 'ctrl-c') return

    const total = askData.options.length + (askData.allowInput ? 1 : 0)
    if (key.type === 'up' || key.type === 'down') {
      askIndex = moveSelect(askIndex, key.type === 'up' ? -1 : 1, total)
      syncAsk()
      return
    }

    if (key.type === 'enter') {
      if (askData.allowInput && askIndex === askData.options.length) {
        const value = askEditor.value.trim()
        if (value.length > 0) submitAsk(value)
        return
      }
      const option = askData.options[askIndex]
      if (option !== undefined) submitAsk(option)
      return
    }

    const inputFocused = askData.allowInput && askIndex === askData.options.length
    if (!inputFocused && key.type === 'text' && askData.allowInput) {
      askIndex = askData.options.length
    }

    if (askData.allowInput && askIndex === askData.options.length) {
      const result = inlineInputKey(askEditor, key)
      if (result.cancel === true) {
        cancelAsk()
        return
      }
      if (result.submit !== undefined) {
        if (result.submit.length > 0) submitAsk(result.submit)
        return
      }
      askEditor = result.input
      syncAsk()
    }
  }

  function dangerModal(): void {
    if (dangerApproval === null) return
    const index = dangerApproval.lines.length - 1
    const remaining = Math.max(0, 3 - dangerApproval.presses)
    const lines = [
      ...dangerApproval.lines,
      copy().common.dangerConfirm(remaining, dangerApproval.action),
    ]
    set({
      type: 'modal',
      modal: {
        title: dangerApproval.title,
        lines,
        selected: index,
        dangerLines: [index],
        pinned: 1,
        reserve: 1,
        dismissible: true,
      },
    })
  }

  function finishDanger(approved: boolean): void {
    const pending = dangerApproval
    dangerApproval = null
    set({ type: 'modal', modal: null })
    pending?.resolve(approved)
  }

  function confirmDanger(
    title: string,
    lines: readonly string[],
    action: string,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      dangerApproval = { title, lines, action, resolve, presses: 0 }
      dangerModal()
    })
  }

  function inputFocused(): boolean {
    if (dangerApproval !== null) return true
    if (settingsEdit !== null) return true
    if (state.setup !== null && state.setup.phase === 'credentials') return true
    if (askData !== null && askData.allowInput && askIndex === askData.options.length) return true
    return false
  }

  function hoverList(hit: ListHit): void {
    if (hit.index < 0) return

    if (hit.area === 'suggestion') {
      if (hit.index < currentSuggestions().length && state.completionIndex !== hit.index) {
        set({ type: 'completion.index', index: hit.index })
      }
      return
    }

    if (hit.area === 'ask') {
      if (askData !== null && hit.index < askData.options.length && askIndex !== hit.index) {
        askIndex = hit.index
        syncAsk()
      }
      return
    }

    if (hit.area === 'setup') {
      if (setupPresetIndex !== hit.index) {
        setupPresetIndex = hit.index
        publishSetup()
      }
      return
    }

    if (hit.area !== 'modal') return

    if (statusOpen) {
      if (hit.index < 3 && statusIndex !== hit.index) {
        statusIndex = hit.index
        statusModal()
      }
      return
    }
    if (storageOpen) {
      if (hit.index < storageChoices.length && storageIndex !== hit.index) {
        storageIndex = hit.index
        storageModal()
      }
      return
    }
    if (rewindOpen) {
      if (hit.index < rewindChoices.length && rewindIndex !== hit.index) {
        rewindIndex = hit.index
        rewindModal()
      }
      return
    }
    if (rewindActionOpen) {
      if (hit.index < REWIND_MODES.length && rewindActionIndex !== hit.index) {
        rewindActionIndex = hit.index
        rewindActionModal()
      }
      return
    }
    if (providerOpen) {
      if (confirmingModelDelete !== null) return
      if (actionMenu !== null) {
        if (hit.index < 2 && actionMenuIndex !== hit.index) {
          actionMenuIndex = hit.index
          actionMenuModal()
        }
        return
      }
      if (hit.index < (state.modal?.selectCount ?? 0) && providerIndex !== hit.index) {
        providerIndex = hit.index
        providerModal()
      }
      return
    }
    if (sessionsOpen) {
      if (hit.index < sessionChoices.length && sessionIndex !== hit.index) {
        sessionIndex = hit.index
        sessionsModal()
      }
      return
    }
    if (settingsOpen) {
      if (hit.index < settingsVisibleItems().length && settingsIndex !== hit.index) {
        settingsFocus = 'content'
        settingsIndex = hit.index
        settingsModal()
      }
    }
  }

  function listHitActionable(hit: ListHit): boolean {
    if (hit.index < 0) return false
    if (hit.area === 'suggestion') return hit.index < currentSuggestions().length
    if (hit.area === 'ask') return askData !== null
    if (hit.area === 'setup') {
      const phase = state.setup?.phase
      return phase === 'trust' || phase === 'provider' || phase === 'failed'
    }
    if (hit.area !== 'modal') return false
    if (storageOpen || rewindOpen || rewindActionOpen || providerOpen) return true
    if (sessionsOpen) return hit.index < sessionVisible.length
    if (statusOpen) return hit.index < 3
    if (settingsOpen) return hit.index < settingsVisibleItems().length
    return false
  }

  function panelTabsActionable(): boolean {
    return statusOpen || pluginsOpen || mcpOpen || contextOpen || settingsOpen
  }

  function hoverPointer(x: number, y: number): void {
    if (dangerApproval !== null) {
      if (renderer.hitAction(x, y)) renderer.hover(x, y)
      else renderer.clearHover()
      return
    }
    if (askData !== null) {
      if (renderer.hitAction(x, y)) {
        renderer.hover(x, y)
        return
      }
      if (inputFocused()) {
        renderer.clearHover()
        return
      }
      const hit = renderer.hitList(x, y)
      if (hit === null || hit.area !== 'ask') {
        renderer.clearHover()
        return
      }
      hoverList(hit)
      renderer.hover(x, y)
      return
    }
    if (inputFocused()) {
      if (renderer.hitAction(x, y)) renderer.hover(x, y)
      else renderer.clearHover()
      return
    }

    if (usage.active) {
      const cell = renderer.hitCell(x, y)
      usage.hover(cell)
      if (cell !== null) {
        renderer.hover(x, y)
        return
      }
    }

    const listHit = renderer.hitList(x, y)
    if (listHit !== null) {
      if (!listHitActionable(listHit)) {
        renderer.clearHover()
        return
      }
      hoverList(listHit)
    } else if (renderer.hitTab(x, y) !== null && !panelTabsActionable()) {
      renderer.clearHover()
      return
    }
    renderer.hover(x, y)
  }

  function copySelection(): void {
    const text = renderer.selectedText()
    if (!text) return
    try {
      copyText(text, copy())
      renderer.selectionCopied()
    } catch (error) {
      setError(messageOf(error))
    }
  }

  function clickMessage(column: number, row: number): boolean {
    const contribution = renderer.hitComponent(column, row)
    if (contribution !== null && uiHub !== null) {
      void uiHub.invoke(contribution).catch((error: unknown) => setError(messageOf(error)))
      return true
    }
    const target = renderer.hit(column, row)
    if (target === 'bottom') {
      set({ type: 'scroll', scroll: 0 })
      return true
    }
    if (target !== null) {
      if (active !== null) renderer.notify(copy().view.switchWhileBusy, 'status')
      else if (target === 'model') openModels()
      else void selectStatusValue(target)
      return true
    }
    const link = renderer.hitLink(column, row)
    if (link !== null) {
      openExternal(link)
      return true
    }
    if (state.modal !== null || state.setup !== null || state.transcript) return false
    const card = renderer.hitCard(column, row)
    if (card === null) return false
    if (state.focusCard >= 0) set({ type: 'focus.card', index: -1 })
    set({ type: 'card.toggle', id: card })
    renderer.hover(column, row)
    return true
  }

  function handleKey(key: Key, forceCancel = false): void {
    if (key.type !== 'wheel') wheel.flush()
    if (key.type === 'ctrl-c' && renderer.selectedText()) {
      copySelection()
      return
    }
    if (key.type !== 'drag' && key.type !== 'release' && key.type !== 'move') {
      const dismiss = key.type === 'escape' && renderer.selectedText() !== ''
      renderer.clearSelection()
      if (dismiss) return
    }
    const binding = forceCancel
      ? ({ type: 'action', action: 'cancel' } as const)
      : resolveKeybinding(tuiConfig.bindings, key)
    const action = binding?.type === 'action' ? binding.action : null
    const cancel = action === 'cancel'

    if (action === 'none') return
    if (action === 'quit') {
      shutdown()
      return
    }
    if (action === 'interrupt') {
      active?.abort()
      return
    }
    if (action === 'redraw') {
      renderer.redraw()
      return
    }

    if (key.type === 'drag') {
      if (scrollbarDrag === null) {
        renderer.dragSelection(key.x, key.y)
        return
      }
      const scroll = renderer.dragScrollbar(scrollbarDrag.target, key.y, scrollbarDrag.grabOffset)
      if (scroll !== null) scrollTo(scroll)
      return
    }

    if (key.type === 'release') {
      if (scrollbarDrag !== null) {
        scrollbarDrag = null
        hoverPointer(key.x, key.y)
      } else {
        const result = renderer.endSelection(key.x, key.y)
        if (result === 'click') clickMessage(key.x, key.y)
        if (result === 'selected' && tuiConfig.copyOnSelect === 'on') copySelection()
      }
      return
    }

    if (key.type !== 'mouse' && key.type !== 'move') {
      scrollbarDrag = null
      renderer.clearHover()
    }

    if (key.type === 'mouse') {
      if (key.button !== 0) return
      scrollbarDrag = null
      renderer.clearHover()
    }

    if (key.type === 'move') {
      hoverPointer(key.x, key.y)
      return
    }

    if (dangerApproval !== null) {
      if (key.type === 'mouse') {
        if (renderer.hitAction(key.x, key.y)) finishDanger(false)
        return
      }
      if (cancel) {
        finishDanger(false)
        return
      }
      if (key.type === 'enter') {
        dangerApproval.presses += 1
        if (dangerApproval.presses >= 3) finishDanger(true)
        else dangerModal()
      }
      return
    }

    if (askData !== null) {
      if (key.type === 'mouse') {
        if (renderer.hitAction(key.x, key.y)) {
          handleAskKey({ type: 'escape' }, true)
          return
        }
        const hit = renderer.hitList(key.x, key.y)
        if (hit !== null && hit.area === 'ask') handleAskHit(hit.index)
        return
      }
      handleAskKey(key, forceCancel)
      return
    }

    if (key.type === 'mouse') {
      const scrollbar = inputFocused() ? null : renderer.hitScrollbar(key.x, key.y)
      if (scrollbar !== null) {
        renderer.hover(key.x, key.y)
        if (scrollbar.kind === 'thumb') {
          scrollbarDrag = { target: scrollbar.target, grabOffset: scrollbar.grabOffset }
        } else {
          scrollTo(scrollbar.scroll)
        }
        return
      }
      const tab = renderer.hitTab(key.x, key.y)
      if (tab !== null && selectPanelTab(tab)) return
      if (renderer.hitSearch(key.x, key.y)) {
        if (settingsOpen) {
          settingsFocus = 'search'
          settingsModal()
          return
        }
        if (sessionsOpen) {
          sessionSearchActive = true
          sessionsModal()
          return
        }
        if (statusOpen || pluginsOpen || mcpOpen || contextOpen) {
          if (infoFocus !== 'search') {
            infoFocusBeforeSearch = infoFocus === 'content' ? 'content' : 'tabs'
          }
          infoFocus = 'search'
          if (statusOpen) statusModal()
          else if (pluginsOpen) pluginsModal()
          else if (mcpOpen) mcpModal()
          else contextModal()
          return
        }
      }
      if (renderer.hitAction(key.x, key.y)) {
        handleKey({ type: 'escape' }, true)
        return
      }
      if (usage.active && usage.click(renderer.hitCell(key.x, key.y))) return
      const listHit = renderer.hitList(key.x, key.y)
      if (listHit !== null) {
        handleListClick(listHit)
        return
      }
      if (renderer.beginSelection(key.x, key.y)) return
      clickMessage(key.x, key.y)
      return
    }

    if (usage.active) {
      if (key.type === 'wheel') {
        const step = 3
        set({
          type: 'scroll',
          scroll:
            key.direction === 'up'
              ? state.scroll + step
              : Math.max(0, state.scroll - step),
        })
        return
      }
      if (cancel) usage.key({ type: 'escape' })
      else if (key.type !== 'escape' && key.type !== 'ctrl-c') usage.key(key)
      return
    }

    if (statusOpen) {
      handleStatusKey(key, forceCancel)
      return
    }

    if (pluginsOpen) {
      handlePluginsKey(key, forceCancel)
      return
    }

    if (mcpOpen) {
      handleMcpKey(key, forceCancel)
      return
    }

    if (contextOpen) {
      handleContextKey(key, forceCancel)
      return
    }

    if (storageOpen) {
      handleStorageKey(key, forceCancel)
      return
    }

    if (rewindOpen) {
      handleRewindKey(key, forceCancel)
      return
    }

    if (rewindActionOpen) {
      handleRewindActionKey(key, forceCancel)
      return
    }

    if (providerOpen) {
      handleProviderKey(key, forceCancel)
      return
    }

    if (sessionsOpen) {
      handleSessionsKey(key, forceCancel)
      return
    }

    if (settingsOpen) {
      handleSettingsKey(key, forceCancel)
      return
    }

    if (key.type === 'wheel') {
      if (state.transcript || (state.mode === 'fullscreen' && !state.modal && !state.setup)) {
        wheel.move(key.direction, state.transcript ? state.transcriptScroll : state.scroll, renderer.scrollLimit())
      }
      return
    }

    if (state.transcript) {
      if (cancel || action === 'transcript') {
        set({ type: 'transcript', open: false })
        return
      }

      const page = Math.max(1, Math.floor(((process.stdout.rows ?? 24) - 3) / 2))
      if (key.type === 'up') set({ type: 'transcript.scroll', scroll: state.transcriptScroll + 1 })
      if (key.type === 'down')
        set({ type: 'transcript.scroll', scroll: Math.max(0, state.transcriptScroll - 1) })
      if (key.type === 'pageup')
        set({ type: 'transcript.scroll', scroll: state.transcriptScroll + page })
      if (key.type === 'pagedown')
        set({ type: 'transcript.scroll', scroll: Math.max(0, state.transcriptScroll - page) })
      if (key.type === 'ctrl-home') set({ type: 'transcript.scroll', scroll: 99999 })
      if (key.type === 'ctrl-end') set({ type: 'transcript.scroll', scroll: 0 })
      return
    }

    if (state.setup !== null) {
      if (state.setup.phase === 'trust') {
        if (cancel) {
          shutdown()
          return
        }
        if (key.type === 'up' || key.type === 'down') {
          trustIndex = trustIndex === 0 ? 1 : 0
          set({ type: 'setup', setup: { ...state.setup, presetIndex: trustIndex } })
          return
        }
        if (key.type === 'enter') confirmTrust()
        return
      }

      if (cancel) {
        backSetup()
        return
      }

      if (key.type === 'escape' || key.type === 'ctrl-c') return

      if (state.setup.phase === 'provider') {
        if (key.type === 'up') {
          setupPresetIndex = Math.max(0, setupPresetIndex - 1)
          publishSetup()
        }
        if (key.type === 'down') {
          setupPresetIndex = Math.min(setupPresets.length - 1, setupPresetIndex + 1)
          publishSetup()
        }
        if (key.type === 'enter') choosePreset()
        return
      }

      if (state.setup.phase === 'review' && key.type === 'enter') void confirmProvider()
      if (state.setup.phase === 'credentials') editProviderField(key)
      return
    }

    if (modalClose) {
      modalClose = false
      set({ type: 'modal', modal: null })
      return
    }

    if (approval !== null) {
      const resolve = approval
      approval = null
      const approved = key.type === 'text' && (key.text === 'y' || key.text === 'Y')
      set({ type: 'modal', modal: null })
      resolve(approved)
      return
    }

    if (cancel) {
      if (active !== null) {
        active.abort()
        return
      }
      if (state.focusCard >= 0) {
        set({ type: 'focus.card', index: -1 })
        return
      }
      if (editor.text.length > 0) {
        editor = createEditor(editor.history)
        set({ type: 'input', text: '' })
        set({ type: 'cursor', cursor: 0 })
        set({ type: 'completion.index', index: 0 })
        return
      }
      if (key.type === 'ctrl-c') shutdown()
      return
    }

    const typingCommand =
      state.modal === null &&
      state.setup === null &&
      !settingsOpen &&
      !modalClose &&
      approval === null
    const suggestions = typingCommand ? currentSuggestions() : []

    if (suggestions.length > 0 && (key.type === 'up' || key.type === 'down')) {
      set({
        type: 'completion.index',
        index: moveSelect(
          state.completionIndex,
          key.type === 'up' ? -1 : 1,
          suggestions.length,
        ),
      })
      return
    }

    if (suggestions.length > 0 && key.type === 'enter') {
      chooseSuggestion(state.completionIndex)
      return
    }

    if (action === 'next-card' || action === 'previous-card') {
      const cards = state.messages
        .map((message, index) => ({ message, index }))
        .filter((entry) => entry.message.role === 'tool' || entry.message.role === 'thinking')
      if (cards.length > 0) {
        const current = cards.findIndex((entry) => entry.index === state.focusCard)
        const step = action === 'next-card' ? 1 : -1
        const next = (current + step + cards.length) % cards.length
        set({ type: 'focus.card', index: cards[next]?.index ?? -1 })
      }
      return
    }

    if (key.type === 'text' && state.focusCard >= 0) {
      set({ type: 'focus.card', index: -1 })
    }

    if (key.type === 'enter' && state.focusCard >= 0) {
      const focused = state.messages[state.focusCard]
      if (focused !== undefined && (focused.role === 'tool' || focused.role === 'thinking')) {
        set({ type: 'card.toggle', id: focused.id })
      }
      return
    }

    if (action === 'transcript') {
      set({ type: 'transcript', open: true })
      return
    }

    if (action === 'toggle-tools') {
      set({ type: 'expand.tools', expanded: !state.expandTools })
      return
    }

    if (action === 'complete') {
      if (currentSuggestions().length > 0) {
        chooseSuggestion(state.completionIndex)
        return
      }
      const completed = completeCommand(state.input)
      if (completed !== null) {
        editor = { ...editor, text: completed, cursor: completed.length, historyIndex: -1 }
        set({ type: 'input', text: completed })
        set({ type: 'cursor', cursor: completed.length })
        set({ type: 'completion.index', index: 0 })
      }
      return
    }

    if (action === 'cycle-mode') {
      void cycleMode()
      return
    }

    if (binding?.type === 'command') {
      void submit(binding.command)
      return
    }

    if (
      state.mode === 'fullscreen' &&
      (key.type === 'pageup' ||
        key.type === 'pagedown' ||
        key.type === 'ctrl-home' ||
        key.type === 'ctrl-end')
    ) {
      const body = Math.max(1, (process.stdout.rows ?? 24) - 6)
      const page = Math.max(1, Math.floor(body / 2))

      if (key.type === 'pageup') set({ type: 'scroll', scroll: state.scroll + page })
      if (key.type === 'pagedown') set({ type: 'scroll', scroll: Math.max(0, state.scroll - page) })
      if (key.type === 'ctrl-home') set({ type: 'scroll', scroll: 99999 })
      if (key.type === 'ctrl-end') set({ type: 'scroll', scroll: 0 })
      return
    }

    const result = applyKey(editor, key)
    editor = result.editor
    set({ type: 'input', text: editor.text })
    set({ type: 'cursor', cursor: editor.cursor })
    set({ type: 'completion.index', index: 0 })

    if (result.submit !== undefined) void submit(result.submit)
  }

  void maybeAskInitialStorage()
  process.stdout.on('resize', () => {
    wheel.close()
    renderer.render(state)
  })
  process.stdin.setRawMode(true)
  process.stdin.resume()

  function consumeKeyInput(final: boolean): void {
    if (keyFlushTimer !== null) {
      clearTimeout(keyFlushTimer)
      keyFlushTimer = null
    }

    const parsed = parseKeyChunk(pendingKeyInput, final)
    pendingKeyInput = parsed.pending
    for (const key of parsed.keys) handleKey(key)

    if (pendingKeyInput.length > 0) {
      keyFlushTimer = setTimeout(() => {
        keyFlushTimer = null
        consumeKeyInput(true)
      }, KEY_SEQUENCE_FLUSH_MS)
    }
  }

  process.stdin.on('data', (chunk: Buffer) => {
    pendingKeyInput += chunk.toString('utf8')
    consumeKeyInput(false)
  })

  function showTrust(): void {
    set({
      type: 'setup',
      setup: {
        phase: 'trust',
        presets: [],
        presetIndex: trustIndex,
        fields: [],
        fieldIndex: 0,
        message: process.cwd(),
      },
    })
  }

  async function continueStartup(): Promise<void> {
    try {
      if (!hasModelEnvOverride() && (await setup.call('needsSetup', {})) === true) {
        if (!modelName && knownProviders().length) openModels()
        else if (!modelName || !activeProfile.baseUrl) await beginSetup()
      }
    } catch {
      // 引导状态读不到时直接进入界面，用户可以随时敲 /setup
    }

    if ((process.env['XATION_RESUME'] ?? '').length > 0) {
      try {
        const info = (await loop.call('sessionInfo', {})) as {
          id?: string
          messages?: number
        }
        if ((info.messages ?? 0) > 0 && (info.id ?? '').length > 0) {
          showStoredRecap(info.id ?? '')
        }
      } catch {
        // 启动时续接失败不阻塞界面；用户仍可以用 /sessions 或 /resume
      }
    }

    const saved = loadPlanState()
    if (saved !== null && readPlan(saved.name, undefined, tuiConfig.language) !== null) {
      if (saved.status !== 'done') {
        set({ type: 'system', text: workflowCopy(tuiConfig.language).activeOnStartup(saved.name) })
      }
    } else if (saved !== null) {
      clearPlanState()
    }
  }

  renderer.render(state)

  if (isTrusted(process.cwd())) {
    void continueStartup()
  } else {
    showTrust()
  }
}

async function runPipe(): Promise<void> {
  const loaded = loadTuiConfig()
  const language = loaded.config.language
  const copy = terminalCopy(language)
  const lines = readline.createInterface({ input: process.stdin, terminal: false })
  const iterator = lines[Symbol.asyncIterator]()
  const noApproval: Ask = async () => false
  const attachments = new AttachmentSession()

  async function nextText(): Promise<string | null> {
    for (;;) {
      const next = await iterator.next()
      if (next.done === true) return null
      const text = String(next.value).trim()
      if (text.length > 0) return text
    }
  }

  for (;;) {
    const text = await nextText()
    if (text === null) break

    if (text === '/attach' || text.startsWith('/attach ')) {
      const rest = text.slice('/attach'.length).trim()
      if (rest.length === 0) {
        process.stdout.write(`${attachmentUsage(language)}\n`)
      } else {
        try {
          const loaded = attachments.add(
            rest,
            process.env['XATION_WORKSPACE'] ?? process.cwd(),
            language,
          )
          process.stdout.write(`${attachedNotice(language, loaded)}\n`)
        } catch (error) {
          process.stderr.write(`${messageOf(error)}\n`)
        }
      }
      continue
    }

    if (text === '/detach' || text.startsWith('/detach ')) {
      const arg = text.slice('/detach'.length).trim()
      if (attachments.count === 0) {
        process.stdout.write(`${noAttachmentsNotice(language)}\n`)
      } else if (arg.length === 0 || arg.toLowerCase() === 'all') {
        const removed = attachments.clear()
        process.stdout.write(`${detachedAllNotice(language, removed.length)}\n`)
      } else {
        const index = Number(arg)
        const removed = attachments.remove(index)
        if (removed === null) {
          process.stderr.write(`${invalidAttachmentIndexNotice(language, arg)}\n`)
        } else {
          process.stdout.write(
            `${detachedOneNotice(language, removed.image.name ?? removed.image.mimeType)}\n`,
          )
        }
      }
      continue
    }

    if (text.startsWith('/')) {
      try {
        const output = await executeCommand(text, noApproval, undefined, copy)
        if (output !== null) {
          process.stdout.write(`${output}\n`)
          continue
        }
      } catch (error) {
        process.stderr.write(`${messageOf(error)}\n`)
        continue
      }
    }

    const images = attachments.take().map((entry) => entry.image)
    let pipeAnswer = ''
    try {
      const view = createTurnView(
        (chunk) => process.stdout.write(chunk),
        language,
      )
      view.begin()
      for await (const event of loop.stream('turn', {
        text,
        language,
        ...(images.length === 0 ? {} : { images }),
      })) {
        const chunk = event as {
          type?: string
          text?: string
          name?: string
          output?: string
          id?: string
        }
        if (chunk.type === 'ask' && chunk.id !== undefined) {
          await loop.call('answer', { id: chunk.id, value: copy.ask.pipelineCannotAsk })
          continue
        }
        if (chunk.type === 'approval' && chunk.id !== undefined) {
          await loop.call('answer', { id: chunk.id, value: 'deny' })
          continue
        }
        if (chunk.type === 'text' || (chunk.type === 'compaction' && chunk.text)) {
          if (chunk.type === 'text') pipeAnswer += chunk.text ?? ''
          view.event({ type: 'text', text: chunk.text ?? '' })
        }
        if (chunk.type === 'tool') {
          view.event({ type: 'tool', name: chunk.name ?? '', output: chunk.output ?? '' })
        }
      }
      view.end()
      lastAnswer = pipeAnswer.trim()
    } catch (error) {
      const message = messageOf(error)

      if (needsConfig(message)) {
        const fields = await setupFields(language)
        const answers: Record<string, string> = {}

        for (const field of fields) {
          process.stdout.write(`${field.label}${copy.pipe.promptSeparator}`)
          const answer = await nextText()
          if (answer === null) {
            process.stderr.write(`${copy.pipe.incompleteConfig}\n`)
            runtime.close()
            process.exit(1)
          }
          answers[field.key] = answer
        }

        await setup.call('submit', { values: answers, language })
        try {
          await testConnection(model, 15_000, language)
          await settings.call('set', { key: 'model.verified', value: 'true' })
          process.stdout.write(`${copy.pipe.connected}\n`)
        } catch (error) {
          process.stderr.write(`${copy.pipe.connectionFailed(messageOf(error))}\n`)
          continue
        }
        await turn(
          text,
          null,
          (chunk) => process.stdout.write(chunk),
          () => {},
          () => {},
          () => {},
          (agent) => {
            if (agent.phase === 'start') {
              process.stdout.write(`\n[agent ${agent.name}] ${agent.task ?? ''}\n`)
            }
            if (agent.phase === 'end') {
              process.stdout.write(`[agent ${agent.name}] ${agent.status ?? 'done'}\n`)
            }
          },
          (ask) => {
            void loop.call('answer', { id: ask.id, value: copy.ask.pipelineCannotAsk })
          },
          (approval) => {
            void loop.call('answer', { id: approval.id, value: 'deny' })
          },
          () => {},
          () => {},
          (event) => { if (event.text) process.stdout.write(event.text) },
          null,
          copy,
          undefined,
          images,
        )
        process.stdout.write('\n')
        continue
      }

      process.stderr.write(`${message}\n`)
    }
  }

  runtime.close()
  process.exit(0)
}
