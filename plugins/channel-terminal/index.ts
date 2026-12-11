import readline from 'node:readline'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { spawn, spawnSync } from 'node:child_process'
import { serve, xationHome } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import type { EffortLevel } from '../../contracts/chat-model/types.ts'
import {
  applyEvent,
  applyKey,
  clampSelect,
  CLAUDE_COLORS,
  colorEnabled,
  commandSuggestions,
  COMMANDS,
  completeCommand,
  createEditor,
  createInlineInput,
  createRenderer,
  createTheme,
  estimateTokens,
  formatDuration,
  formatTokens,
  initialState,
  inlineInputKey,
  MONO_COLORS,
  moveSelect,
  parseKeys,
  readMode,
  selectRows,
  writeMode,
} from '../../tui/src/index.ts'
import type {
  InlineInput,
  Key,
  ListHit,
  Renderer,
  ThemeColors,
  ViewEvent,
  ViewMessage,
  ViewModal,
  ViewSetup,
} from '../../tui/src/index.ts'
import { fillTemplate, loadThemeFile, loadTuiConfig, saveTuiConfig } from './config.ts'
import type { TuiConfig } from './config.ts'
import { testConnection } from './connectivity.ts'
import { appendHistory, loadHistory, searchHistory } from './history.ts'
import { isTrusted, trustDirectory, trustPath } from './trust.ts'
import { deletePlan, listPlans, readPlan, savePlan } from './plans.ts'
import { costOf, formatUsd, pricesFrom } from './cost.ts'
import { installGit, installLocal, listInstalled, removePlugin } from './marketplace.ts'
import { createTurnView } from './view.ts'
import { initProjectMemory } from './init.ts'
import { loadRecap, saveRecap } from './recap.ts'
import { requestRecap } from './recap-model.ts'
import { filterPanelLines, panelKeyAction } from './panel-focus.ts'
import type { PanelFocus } from './panel-focus.ts'
import { buildContextReport } from './context-report.ts'
import type { ContextReport } from './context-report.ts'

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
}

interface SessionSummary {
  readonly id: string
  readonly messages: number
  readonly at: number
  readonly preview: string
  readonly storage?: string
}

interface SessionRecord {
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  readonly content: string
  readonly toolName?: string
  readonly at?: number
}

interface SessionRecords {
  readonly id: string
  readonly records: readonly SessionRecord[]
}

type RewindMode = 'both' | 'conversation' | 'files' | 'summary'

type StorageAction =
  | { readonly type: 'clear' }
  | { readonly type: 'convert'; readonly sessionId: string }

interface WorkspaceSwitch {
  readonly ok: boolean
  readonly message: string
  readonly workspace?: string
}

const REWIND_ACTIONS: ReadonlyArray<{ readonly label: string; readonly mode: RewindMode }> = [
  { label: '对话 + 文件', mode: 'both' },
  { label: '只回退对话', mode: 'conversation' },
  { label: '只回退文件', mode: 'files' },
  { label: '对话 + 文件，并总结被放弃部分', mode: 'summary' },
]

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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function copyText(text: string): void {
  const candidates: Array<{ command: string; args: string[] }> =
    process.platform === 'darwin'
      ? [{ command: 'pbcopy', args: [] }]
      : process.platform === 'win32'
        ? [{ command: 'clip', args: [] }]
        : [
            { command: 'wl-copy', args: [] },
            { command: 'xclip', args: ['-selection', 'clipboard'] },
          ]

  const failures: string[] = []
  for (const candidate of candidates) {
    const result = spawnSync(candidate.command, candidate.args, { input: text })
    if (result.error === undefined && result.status === 0) return
    failures.push(result.error?.message ?? `${candidate.command} 退出码 ${result.status ?? '?'}`)
  }
  throw new Error(`复制失败：${failures.join('；')}；下一步检查系统剪贴板工具是否可用`)
}

function storageLabel(storage: string): string {
  if (storage === 'jsonl') return '线性'
  if (storage === 'tree') return '树形'
  if (storage === 'memory') return '内存'
  return storage.length > 0 ? storage : '未知'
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

function expandHome(target: string): string {
  if (target === '~') return os.homedir()
  if (target.startsWith('~/') || target.startsWith('~\\')) {
    return path.join(os.homedir(), target.slice(2))
  }
  return target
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
  return /未配置模型|XATION_BASE_URL|XATION_API_KEY|XATION_MODEL/.test(error)
}

const EFFORT_LEVELS: readonly EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max']
const DEFAULT_EFFORT_LEVELS: readonly EffortLevel[] = ['low', 'medium', 'high']

function isEffortLevel(value: unknown): value is EffortLevel {
  return typeof value === 'string' && (EFFORT_LEVELS as readonly string[]).includes(value)
}

function parseEffort(value: string | undefined): EffortLevel | null {
  return isEffortLevel(value) ? value : null
}

async function refreshEffortLevels(): Promise<void> {
  try {
    const info = (await model.call('describe', {})) as { efforts?: unknown } | null
    if (Array.isArray(info?.efforts)) {
      effortLevels = [...new Set(info.efforts.filter(isEffortLevel))]
    } else {
      effortLevels = [...DEFAULT_EFFORT_LEVELS]
    }
  } catch {
    // 旧模型插件没有 describe；按原来的三档处理
    effortLevels = [...DEFAULT_EFFORT_LEVELS]
  }
  if (effort !== null && !effortLevels.includes(effort)) effort = null
}

interface UsageEvent {
  readonly type: 'usage'
  readonly inputTokens: number
  readonly outputTokens: number
  readonly contextWindow: number
  readonly sessionTokens: number
}

let loop: Client
let tools: Client
let policy: Client
let host: Client
let setup: Client
let diagnostics: Client
let settings: Client
let model: Client
let jobs: Client
let mode = 'unknown'
let modes: string[] = []
let effort: EffortLevel | null = null
let effortLevels: EffortLevel[] = [...DEFAULT_EFFORT_LEVELS]
let lastAnswer = ''
let sessionInput = 0
let sessionOutput = 0

const runtime = await serve({
  name: 'channel-terminal',
  version: '0.0.1',
  provides: { channel: '1.0.0' },
  optionalRequires: { 'usage-calendar': '^1.0.0' },
  requires: {
    'chat-loop': '^1.0.0',
    'chat-model': '^1.2.0',
    jobs: '^1.0.0',
    tool: '^1.1.0',
    policy: '^1.0.0',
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
host = runtime.client('host')
setup = runtime.client('setup')
settings = runtime.client('settings')
diagnostics = runtime.client('diagnostics')
model = runtime.client('chat-model')
jobs = runtime.client('jobs')

interface UsageCalendarCell {
  readonly date: string
  readonly row: number
  readonly col: number
}

interface UsageCalendarPanel {
  readonly title: string
  readonly lines: readonly string[]
  readonly hint: string
  readonly cells: readonly UsageCalendarCell[]
}

interface UsageDetailPanel {
  readonly title: string
  readonly lines: readonly string[]
  readonly hint: string
}

const usageCalendar = runtime.has('usage-calendar')
  ? runtime.client('usage-calendar')
  : null

function usageLines(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  return value.every((line): line is string => typeof line === 'string') ? value : null
}

function asUsageCalendarPanel(value: unknown): UsageCalendarPanel | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const panel = value as Record<string, unknown>
  const lines = usageLines(panel['lines'])
  if (typeof panel['title'] !== 'string' || typeof panel['hint'] !== 'string' || lines === null) {
    return null
  }
  if (!Array.isArray(panel['cells'])) return null
  const cells: UsageCalendarCell[] = []
  for (const raw of panel['cells']) {
    if (raw === null || typeof raw !== 'object') return null
    const cell = raw as Record<string, unknown>
    if (
      typeof cell['date'] !== 'string' ||
      typeof cell['row'] !== 'number' ||
      typeof cell['col'] !== 'number'
    ) {
      return null
    }
    cells.push({ date: cell['date'], row: cell['row'], col: cell['col'] })
  }
  return { title: panel['title'], lines, hint: panel['hint'], cells }
}

function asUsageDetailPanel(value: unknown): UsageDetailPanel | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const panel = value as Record<string, unknown>
  const lines = usageLines(panel['lines'])
  if (typeof panel['title'] !== 'string' || typeof panel['hint'] !== 'string' || lines === null) {
    return null
  }
  return { title: panel['title'], lines, hint: panel['hint'] }
}
mode = String(await policy.call('getMode', {}))
try {
  const listed = (await policy.call('modes', {})) as string[]
  modes = Array.isArray(listed) && listed.length > 0 ? listed : [mode]
} catch {
  modes = [mode]
}
const storedSettings = (await settings.call('all', {})) as Record<string, string>
effort = parseEffort(process.env['XATION_EFFORT'] ?? storedSettings['model.effort'])
await refreshEffortLevels()
let modelName = process.env['XATION_MODEL'] ?? storedSettings['model.model'] ?? ''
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

async function pluginDetails(): Promise<string[]> {
  return (await pluginStatus()).map((plugin) => {
    const provides = Object.entries(plugin.provides ?? {})
      .map(([name, version]) => `${name}@${version}`)
      .join(', ')
    const requires = Object.entries(plugin.requires ?? {})
      .map(([name, range]) => `${name}@${range}`)
      .join(', ')

    const state = plugin.state === 'active' ? '✓' : plugin.state
    const parts = [`${plugin.name}@${plugin.version} ${state}`]
    if (provides.length > 0) parts.push(`提供: ${provides}`)
    if (requires.length > 0) parts.push(`需要: ${requires}`)
    if ((plugin.reason ?? '').length > 0) parts.push(`原因: ${plugin.reason}`)
    return parts.join('  ')
  })
}

async function setupFields(): Promise<SetupField[]> {
  const fields = (await setup.call('fields', {})) as Array<{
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

function previewDiff(previous: string | null, next: string): string[] {
  const oldLines = previous === null ? [] : previous.split('\n')
  const nextLines = next.split('\n')
  const lines: string[] = []

  lines.push(previous === null ? '（新文件）' : `旧文件 ${oldLines.length} 行`)
  lines.push(`+ 新内容 ${nextLines.length} 行`)

  for (const line of nextLines.slice(0, 8)) lines.push(`+ ${line}`)
  if (nextLines.length > 8) lines.push(`+ …还有 ${nextLines.length - 8} 行`)

  return lines
}

async function turn(
  text: string,
  effort: EffortLevel | null,
  onText: (chunk: string) => void,
  onThinking: (chunk: string) => void,
  onUsage: (usage: UsageEvent) => void,
  onTool: (name: string, output: string) => void,
  onAsk: (ask: {
    readonly id: string
    readonly question: string
    readonly options: readonly string[]
    readonly allowInput: boolean
  }) => void,
  autocompact: {
    readonly mode?: string
    readonly percent?: string
    readonly tokens?: string
  } | null,
  signal?: AbortSignal,
): Promise<void> {
  const options = signal === undefined ? {} : { signal }
  const payload = {
    text,
    ...(effort === null ? {} : { effort }),
    ...(autocompact === null ? {} : { autocompact }),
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
    }

    if (chunk.type === 'text') onText(chunk.text ?? '')
    if (chunk.type === 'thinking') {
      const thinking = chunk.text ?? ''
      if (thinking.length > 0) onThinking(thinking)
    }
    if (chunk.type === 'tool') onTool(chunk.name ?? '工具', chunk.output ?? '')
    if (chunk.type === 'ask') {
      onAsk({
        id: chunk.id ?? '',
        question: chunk.question ?? '',
        options: Array.isArray(chunk.options) ? chunk.options : [],
        allowInput: chunk.allowInput !== false,
      })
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

async function generateRecapText(): Promise<string | null> {
  const stored = (await settings.call('all', {})) as Record<string, string>
  if ((stored['recap.provider'] ?? 'current') !== 'endpoint') {
    return (await loop.call('recap', {})) as string | null
  }

  const records = (await loop.call('history', {})) as SessionRecord[]
  if (records.length === 0) return null
  return requestRecap(
    {
      baseUrl: stored['recap.baseUrl'] ?? '',
      model: stored['recap.model'] ?? '',
      apiKey: stored['recap.apiKey'] ?? '',
    },
    records,
  )
}

async function switchWorkspace(target: string): Promise<WorkspaceSwitch> {
  const previous = process.env['XATION_WORKSPACE'] ?? process.cwd()
  const resolved = path.resolve(previous, expandHome(target))
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    return {
      ok: false,
      message: `目录不存在：${resolved}；/cd 到一个已存在的目录`,
    }
  }

  const real = fs.realpathSync(resolved)
  const clients = [
    ['循环', loop],
    ['工具', tools],
    ['策略', policy],
    ['任务', jobs],
  ] as const
  const results = await Promise.allSettled(
    clients.map(([, client]) => client.call('setWorkspace', { path: real })),
  )
  const failed = results.flatMap((result, index) => {
    if (result.status === 'fulfilled') return []
    const name = clients[index]?.[0] ?? '未知'
    return [`${name}：${messageOf(result.reason)}`]
  })

  if (failed.length > 0) {
    await Promise.allSettled(
      clients.map(([, client]) => client.call('setWorkspace', { path: previous })),
    )
    return {
      ok: false,
      message: `工作区切换失败：${failed.join('；')}。已尝试回到 ${previous}`,
    }
  }

  const warnings: string[] = []
  const toolResult = results[1]
  if (toolResult?.status === 'fulfilled') {
    const value = toolResult.value as { warnings?: unknown }
    if (Array.isArray(value.warnings)) {
      warnings.push(...value.warnings.filter((item): item is string => typeof item === 'string'))
    }
  }

  try {
    process.chdir(real)
  } catch (error) {
    await Promise.allSettled(
      clients.map(([, client]) => client.call('setWorkspace', { path: previous })),
    )
    return {
      ok: false,
      message: `无法进入 ${real}：${messageOf(error)}。已尝试回到 ${previous}`,
    }
  }

  process.env['XATION_WORKSPACE'] = real
  return {
    ok: true,
    message: `工作区已切换到 ${real}（会话不变${isTrusted(real) ? '' : '；新目录未信任，写入前会询问'}）${
      warnings.length > 0 ? `\n工具提醒：${warnings.join('；')}` : ''
    }`,
    workspace: real,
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

function dependentLines(dependents: readonly DependentInfo[]): string[] {
  return dependents.map(
    (entry) => `  ${entry.plugin} 依赖 ${entry.capability}${entry.optional ? '（可选）' : ''}`,
  )
}

function describeDependents(dependents: readonly DependentInfo[]): string {
  return dependents
    .map((entry) => `${entry.plugin} 依赖 ${entry.capability}${entry.optional ? '（可选）' : ''}`)
    .join('；')
}

async function executeCommand(
  text: string,
  ask: Ask,
  confirmDanger?: DangerConfirm,
): Promise<string | null> {
  if (!text.startsWith('/')) return null

  const command = text.split(' ')[0] ?? ''
  const rest = text.slice(command.length).trim()

  switch (command) {
    case '/help':
      return ['命令（Tab 补全）：', ...COMMANDS.map((entry) => `  ${entry.name}  ${entry.description}`)].join('\n')

    case '/mode': {
      if (rest.length === 0) return `当前模式：${mode}`
      try {
        mode = String(await policy.call('setMode', { mode: rest }))
        return ''
      } catch (error) {
        return messageOf(error)
      }
    }

    case '/plugins':
      return (await pluginDetails()).join('\n')

    case '/version': {
      const plugins = await pluginStatus()
      return [
        `内核 ${kernelVersion()}`,
        ...plugins.map((plugin) => `${plugin.name}@${plugin.version}（${plugin.state}）`),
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

      let modelLabel = '未知'
      try {
        const info = (await model.call('describe', {})) as {
          model?: unknown
          contextWindow?: unknown
        } | null
        if (info !== null && typeof info.model === 'string') {
          modelLabel = info.model
          if (typeof info.contextWindow === 'number') {
            modelLabel += `（上下文 ${info.contextWindow}）`
          }
        }
      } catch {
        // 模型插件可以不实现 describe
      }

      let sessionLine = '会话：未开始'
      try {
        const status = (await loop.call('sessionStatus', {})) as {
          exists?: boolean
          id?: unknown
          messages?: unknown
          tokens?: unknown
          storage?: unknown
        }
        if (status.exists === true && typeof status.id === 'string') {
          const storage =
            typeof status.storage === 'string' ? storageLabel(status.storage) : '未知'
          sessionLine = `会话：${status.id}（${Number(status.messages ?? 0)} 条，${storage}，${Number(status.tokens ?? 0)} tok）`
        }
      } catch {
        sessionLine = '会话：状态不可用'
      }

      const workspace = process.env['XATION_WORKSPACE'] ?? process.cwd()
      const lines = [
        `版本：内核 ${kernelVersion()}，插件 ${active}/${plugins.length} 运行`,
        `模型：${modelLabel}`,
        `工作区：${workspace}`,
        sessionLine,
        `信任：${isTrusted(workspace) ? '已信任' : '未信任（/trust add）'}`,
      ]

      try {
        const sources = (await tools.call('sources', {})) as Array<{
          name?: unknown
          info?: unknown
        }>
        const entry = mcpSource(sources)
        if (entry === undefined) {
          lines.push('MCP：插件未安装')
        } else {
          const info = (entry.info ?? {}) as {
            configured?: unknown
            connected?: unknown
            warnings?: unknown
          }
          const configured = Array.isArray(info.configured) ? info.configured.length : 0
          const connected = Array.isArray(info.connected) ? info.connected.length : 0
          const warnings = Array.isArray(info.warnings) ? info.warnings.length : 0
          lines.push(
            `MCP：${connected}/${configured} 连上${warnings > 0 ? `，${warnings} 条警告` : ''}`,
          )
        }
      } catch {
        lines.push('MCP：状态不可用')
      }

      const failed = plugins.filter((plugin) => plugin.state !== 'active')
      if (failed.length > 0) {
        lines.push(
          `插件异常：${failed.map((plugin) => `${plugin.name}(${plugin.state})`).join('、')}`,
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
            return 'MCP 插件没有安装；安装 tool-mcp'
          }
          const name = typeof entry.name === 'string' ? entry.name : ''
          if (name.length === 0) return '找不到 MCP 工具来源；/mcp 查看状态'
          const info = (await tools.call('reloadSource', { name })) as {
            warnings?: unknown
          }
          const warnings = Array.isArray(info.warnings)
            ? info.warnings.filter((value): value is string => typeof value === 'string')
            : []
          return `MCP 已重新加载${warnings.length > 0 ? `\n${warnings.join('\n')}` : ''}`
        } catch (error) {
          return `MCP 重新加载失败：${messageOf(error)}`
        }
      }

      try {
        const sources = (await tools.call('sources', {})) as Array<{
          name?: unknown
          info?: unknown
        }>
        const entry = mcpSource(sources)
        if (entry === undefined) {
          return 'MCP 插件没有安装；安装 tool-mcp'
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

        const lines = [`配置文件：${files.length} 个`]
        for (const file of files) lines.push(`  ✓ ${file}`)
        lines.push(`服务器：${connected.length}/${configured.length} 连上`)
        for (const name of configured) {
          const isConnected = connected.includes(name)
          const count = toolNames.filter((tool) => tool.startsWith(`mcp__${name}__`)).length
          lines.push(
            `  ${isConnected ? '✓' : '✗'} ${name}${isConnected ? `（${count} 个工具）` : ''}`,
          )
        }
        for (const warning of warnings) lines.push(`  ! ${warning}`)
        return lines.join('\n')
      } catch (error) {
        return `读取 MCP 状态失败：${messageOf(error)}`
      }
    }

    case '/events': {
      const recent = (await diagnostics.call('recent', { limit: 10 })) as Array<{
        topic: string
        at: number
      }>
      if (recent.length === 0) return '还没有工具事件'
      return recent.map((event) => `${new Date(event.at).toISOString()}  ${event.topic}`).join('\n')
    }

    case '/session': {
      const info = (await loop.call('sessionInfo', {})) as {
        id: string
        resumed: boolean
        messages: number
      }
      const current = (await loop.call('sessionStorage', {})) as {
        storage?: string | null
      }
      const storage =
        current.storage === null || current.storage === undefined
          ? '未知'
          : storageLabel(current.storage)
      return `${info.id}（${info.resumed ? '已续接' : '新会话'}，${info.messages} 条记录，${storage}）`
    }

    case '/rewind':
      return '交互模式用 /rewind 选择会话回退点；管道模式请用 /undo 回退文件'

    case '/cd': {
      const target = rest.trim()
      if (target.length === 0) {
        return `当前工作区：${process.env['XATION_WORKSPACE'] ?? process.cwd()}`
      }
      return (await switchWorkspace(target)).message
    }

    case '/init':
      return '交互模式用 /init 生成 XATION.md'

    case '/doctor':
      return '交互模式用 /doctor 体检'

    case '/autocompact':
      return '交互模式用 /autocompact off | 80% | 120000'

    case '/clear': {
      const storage = rest.trim()
      const result = (await loop.call(
        'clear',
        storage.length > 0 ? { storage } : {},
      )) as { id: string }
      return `已开始新会话 ${result.id}${storage.length > 0 ? `（${storageLabel(storage)}）` : ''}`
    }

    case '/compact': {
      const result = (await loop.call('compact', {})) as {
        dropped: number
        messages: number
        summarized: boolean
      }
      if (result.dropped === 0) return '没有需要压缩的内容'
      return result.summarized
        ? `已把 ${result.dropped} 条较早消息压缩成摘要，当前 ${result.messages} 条`
        : `摘要失败，已丢弃 ${result.dropped} 条较早消息，当前 ${result.messages} 条`
    }

    case '/recap': {
      const recap = await generateRecapText()
      if (recap === null) return '还没有可回顾的内容'
      const info = (await loop.call('sessionInfo', {})) as {
        id?: string
        messages?: number
      }
      if ((info.id ?? '').length > 0) {
        saveRecap(xationHome(), info.id ?? '', info.messages ?? 0, recap)
      }
      return `回顾：${recap}`
    }

    case '/provider':
      return '交互模式用 /provider 选择提供商；管道模式请直接设置 XATION_BASE_URL / XATION_MODEL'

    case '/connect':
      return '交互模式用 /connect 输入地址、密钥和模型；管道模式请设置 XATION_BASE_URL / XATION_API_KEY / XATION_MODEL'

    case '/sessions': {
      const list = (await loop.call('sessions', {})) as SessionSummary[]
      if (!Array.isArray(list) || list.length === 0) return '还没有保存的会话'
      return list
        .map(
          (entry, index) =>
            `${index + 1}. ${entry.storage === undefined ? '' : `[${storageLabel(entry.storage)}] `}${entry.id}  ${entry.messages} 条  ${entry.preview}`,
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
          return '没有安装会话存储插件；安装 session-jsonl 或 session-tree'
        }
        return [
          `可用：${available.map(storageLabel).join('、')}`,
          `默认：${storageLabel(info.default ?? '')}`,
          `当前会话：${current.storage === null || current.storage === undefined ? '未知' : storageLabel(current.storage)}`,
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
        return '用法：/convert <jsonl|tree|memory> [会话 id]'
      }
      let sessionId = target
      if (sessionId === 'current') {
        const info = (await loop.call('sessionInfo', {})) as { id?: string }
        sessionId = info.id ?? ''
      }
      if (sessionId.length === 0) return '没有可转换的会话'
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
        if (!result.converted) return `会话 ${sessionId} 已经使用 ${storageLabel(result.to)}`
        return `已把会话 ${sessionId} 从 ${storageLabel(result.from)} 转到 ${storageLabel(result.to)}（${result.records} 条；树转线性只保留当前分支）`
      } catch (error) {
        return messageOf(error)
      }
    }

    case '/resume': {
      if (rest.length === 0) return '用法：/resume <id|latest>；交互模式可直接用 /sessions 选择'
      try {
        const data = (await loop.call(
          'resume',
          rest === 'latest' ? { latest: true } : { sessionId: rest },
        )) as SessionRecords
        return `已恢复会话 ${data.id}（${data.records.length} 条）`
      } catch (error) {
        return messageOf(error)
      }
    }

    case '/undo': {
      return runTool('rewind', rest.length > 0 ? { path: rest } : {})
    }

    case '/history': {
      const entries = searchHistory(rest, 20)
      if (entries.length === 0) return '没有匹配的历史输入'
      return entries.map((entry) => `${new Date(entry.at).toISOString()}  ${entry.text}`).join('\n')
    }

    case '/skills': {
      const list = (await loop.call('skills', {})) as Array<{
        name?: unknown
        description?: unknown
      }>
      if (!Array.isArray(list) || list.length === 0) {
        return `没有可用技能；把 SKILL.md 放到 ${path.join(xationHome(), 'skills')}`
      }
      return [
        '技能：',
        ...list.map((entry) => `  ${String(entry.name ?? '')}  ${String(entry.description ?? '')}`),
      ].join('\n')
    }

    case '/hooks': {
      const info = (await loop.call('hooks', {})) as {
        config?: unknown
        warnings?: unknown
      } | null
      const config =
        info !== null && typeof info.config === 'object' && info.config !== null
          ? (info.config as Record<string, unknown>)
          : {}
      const lines: string[] = []
      for (const [event, rules] of Object.entries(config)) {
        if (!Array.isArray(rules)) continue
        lines.push(`${event}：`)
        for (const rule of rules) {
          if (rule === null || typeof rule !== 'object') continue
          const record = rule as { matcher?: unknown; command?: unknown }
          const matcher = typeof record.matcher === 'string' ? ` [${record.matcher}]` : ''
          lines.push(`  ${matcher}${String(record.command ?? '')}`)
        }
      }
      const warnings = Array.isArray(info?.warnings)
        ? info.warnings.filter((value): value is string => typeof value === 'string')
        : []
      if (warnings.length > 0) lines.push('', `警告：${warnings.join('；')}`)
      return lines.length > 0 ? ['Hooks：', ...lines].join('\n') : '没有配置 hooks'
    }

    case '/tasks':
      return executeCommand('/job list', ask, confirmDanger)

    case '/copy': {
      const text = lastAnswer.trim()
      if (text.length === 0) return '没有可复制的回答；先让模型回答一轮'
      try {
        copyText(text)
        return `已复制最近一次回答（${text.length} 字）`
      } catch (error) {
        return messageOf(error)
      }
    }

    case '/export': {
      const records = (await loop.call('history', {})) as SessionRecord[]
      const target =
        rest.length > 0
          ? path.resolve(rest)
          : path.join(
              xationHome(),
              'exports',
              `session-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`,
            )
      const body = records
        .map((record) => `[${record.role}]\n${record.content}`)
        .join('\n\n')
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, `${body}\n`, 'utf8')
      return `已导出 ${records.length} 条记录到 ${target}`
    }

    case '/diff': {
      const status = spawnSync('git', ['status', '--short'], {
        cwd: process.cwd(),
        encoding: 'utf8',
      })
      if (status.error !== undefined) {
        return `无法运行 git diff：${status.error.message}；确认这里是一个 git 工作区`
      }
      const stat = spawnSync('git', ['diff', '--stat'], {
        cwd: process.cwd(),
        encoding: 'utf8',
      })
      const parts = [status.stdout.trim(), stat.stdout.trim()].filter((part) => part.length > 0)
      return parts.length > 0 ? parts.join('\n\n') : '工作区没有改动'
    }

    case '/model': {
      if (rest.length === 0) {
        return `当前模型：${modelName}；/model <模型名>，或 /provider 选择提供商`
      }
      await settings.call('set', { key: 'model.model', value: rest })
      modelName = rest
      await refreshEffortLevels()
      return `模型已设为 ${rest}`
    }

    case '/usage':
      return '用量日历只在交互界面可用；请在终端界面运行 /usage'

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
        ? `会话累计：输入 ${sessionInput} tok · 输出 ${sessionOutput} tok · 合计 ${total} tok（窗口 ${window} tok）`
        : `会话累计：输入 ${sessionInput} tok · 输出 ${sessionOutput} tok · 合计 ${total} tok`
    }

    case '/outline': {
      const action = rest.split(/\s+/)[0] ?? 'list'
      const remainder = rest.slice(action.length).trim()
      const plans = listPlans()

      if (rest.length === 0 || action === 'list') {
        if (plans.length === 0) return '还没有计划文件；/outline save <名字>'
        return plans
          .map((entry) => `${new Date(entry.at).toISOString()}  ${entry.name}`)
          .join('\n')
      }

      if (action === 'show') {
        if (remainder.length === 0) return '用法：/outline show <名字>'
        return readPlan(remainder) ?? `没有这个计划：${remainder}`
      }

      if (action === 'save') {
        const name = remainder.split(/\s+/)[0] ?? ''
        if (name.length === 0) return '用法：/outline save <名字> [内容]'
        const inline = remainder.slice(name.length).trim()
        const content = inline.length > 0 ? inline : lastAnswer
        if (content.length === 0) return '还没有可保存的回答；先在正文里写内容'
        savePlan(name, content)
        return `计划已保存：${name}`
      }

      if (action === 'delete') {
        if (remainder.length === 0) return '用法：/outline delete <名字>'
        return deletePlan(remainder) ? `已删除计划：${remainder}` : `没有这个计划：${remainder}`
      }

      return `未知计划操作：${action}；list / show / save / delete`
    }

    case '/cost': {
      const cost = formatUsd(costOf(sessionInput, sessionOutput, prices))
      const configured = prices.inputPerMillion > 0 || prices.outputPerMillion > 0
      return [
        `输入 ${sessionInput} tok · 输出 ${sessionOutput} tok`,
        `单价：输入 $${prices.inputPerMillion}/M · 输出 $${prices.outputPerMillion}/M`,
        configured
          ? `估算成本：${cost}`
          : '还没有配置单价；设置 XATION_PRICE_INPUT / XATION_PRICE_OUTPUT，或写入 model.priceInput / model.priceOutput',
      ].join('\n')
    }

    case '/market': {
      const action = rest.split(/\s+/)[0] ?? 'list'
      const remainder = rest.slice(action.length).trim()

      if (rest.length === 0 || action === 'list') {
        const installed = listInstalled()
        return installed.length === 0
          ? '没有安装插件'
          : installed.map((plugin) => `${plugin.name}@${plugin.version}`).join('\n')
      }

      if (action === 'install') {
        const trust = /\s--trust$/.test(remainder)
        const source = remainder.replace(/\s--trust$/, '').trim()
        if (source.length === 0) return '用法：/market install <目录或 git 地址> --trust'
        const remote = /^(https?:\/\/|git@|ssh:\/\/)/.test(source)
        const result = remote
          ? installGit(source, trust)
          : installLocal(source, trust)
        try {
          await host.call('load', { name: result.name })
          return `已安装并热装载 ${result.name}`
        } catch (error) {
          return `已安装 ${result.name}，但热装载失败：${messageOf(error)}；修复后执行 /market reload ${result.name}，或重启 xation`
        }
      }

      if (action === 'reload') {
        const name = remainder.trim()
        if (name.length === 0) return '用法：/market reload <名字>'
        const dependents = await marketDependents(name)
        try {
          await host.call('reload', { name })
          return dependents.length === 0
            ? `已热重载 ${name}`
            : `已热重载 ${name}；${dependents.length} 个消费者会在下一次调用时自动重连`
        } catch (error) {
          return `热重载 ${name} 失败：${messageOf(error)}；检查插件日志，或重启 xation`
        }
      }

      if (action === 'remove') {
        const force = /\s--force$/.test(remainder)
        const stripped = remainder.replace(/\s--force$/, '')
        const trust = /\s--trust$/.test(stripped)
        const name = stripped.replace(/\s--trust$/, '').trim()
        if (name.length === 0) return '用法：/market remove <名字> --trust [--force]'
        if (!trust) {
          return '删除插件需要显式信任；在命令末尾加 --trust'
        }

        const dependents = await marketDependents(name)
        let confirmed = force
        if (dependents.length > 0 && !force) {
          if (confirmDanger === undefined) {
            return `拒绝卸载 ${name}：${describeDependents(dependents)}。管道模式必须显式加 --force`
          }
          const lines = [
            `${name} 正在被这些插件使用：`,
            ...dependentLines(dependents),
            '',
            '现在卸载可能让正在进行的回答失败、工具消失、模型输出异常，甚至让程序崩溃。',
            '',
            'Continue, I fully understand what I am doing and am sure about this operation, I accept any loss what may happens.',
          ]
          confirmed = await confirmDanger('危险操作', lines, `卸载 ${name}`)
          if (!confirmed) return '已取消卸载'
        }

        try {
          await host.call('unload', { name, force: confirmed })
        } catch (error) {
          const message = messageOf(error)
          if (!message.includes('没有在运行')) {
            return `卸载 ${name} 失败：${message}；先 /plugins 查看状态`
          }
        }

        return removePlugin(name, trust)
          ? `已卸载并删除 ${name}`
          : `没有找到已安装的 ${name}，但运行中的实例已经卸载`
      }

      return `未知市场操作：${action}；list / install / reload / remove`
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
          ? '没有后台任务'
          : running.map((job) => `${job.id}  ${job.status}  ${job.command}`).join('\n')
      }

      if (action === 'start') {
        if (remainder.length === 0) return '用法：/job start <命令>'
        const started = (await jobs.call('start', { command: remainder })) as { id: string }
        return `已启动 ${started.id}`
      }

      if (action === 'logs') {
        if (remainder.length === 0) return '用法：/job logs <id>'
        const output = (await jobs.call('logs', { id: remainder })) as {
          stdout: string
          stderr: string
        }
        return [`stdout：\n${output.stdout || '（空）'}`, `stderr：\n${output.stderr || '（空）'}`].join('\n')
      }

      if (action === 'stop') {
        if (remainder.length === 0) return '用法：/job stop <id>'
        return (await jobs.call('stop', { id: remainder })) ? `已停止 ${remainder}` : `${remainder} 已经结束`
      }

      return `未知后台操作：${action}；list / start / logs / stop`
    }

    case '/trust': {
      if (rest.trim() === 'add') {
        if (isTrusted(process.cwd())) return `已信任：${process.cwd()}`
        trustDirectory(process.cwd())
        return `已信任：${process.cwd()}；/cd . 让项目 MCP 配置重新加载`
      }
      return isTrusted(process.cwd())
        ? `已信任：${process.cwd()}\n${trustPath()}`
        : `未信任：${process.cwd()}；/trust add 信任当前目录，或重启后在确认页选择“信任”`
    }

    case '/transcript':
      return '转录浏览只在交互终端可用'

    case '/permissions': {
      const info = (await policy.call('permissions', {})) as {
        rules: { allow: string[]; ask: string[]; deny: string[] }
        warnings: string[]
      }
      const lines = [
        `allow：${info.rules.allow.join(', ') || '（空）'}`,
        `ask：${info.rules.ask.join(', ') || '（空）'}`,
        `deny：${info.rules.deny.join(', ') || '（空）'}`,
      ]
      if (info.warnings.length > 0) lines.push(`配置问题：${info.warnings.join('；')}`)
      return lines.join('\n')
    }

    case '/ls':
      return runTool('list', { path: rest.length > 0 ? rest : '.' })

    case '/read':
      if (rest.length === 0) return '用法：/read <文件>'
      return runTool('read', { path: rest })

    case '/write': {
      const space = rest.indexOf(' ')
      if (space === -1) return '用法：/write <文件> <内容>'

      const target = rest.slice(0, space)
      const content = rest.slice(space + 1)
      const verdict = await decide('write', 'edit')

      if (verdict.decision === 'deny') return `已拒绝：${verdict.reason}`

      if (verdict.decision === 'ask') {
        const previous = await readPrevious(target)
        const approved = await ask(verdict.reason, {
          title: `写入 ${target}`,
          lines: previewDiff(previous, content),
        })
        if (!approved) return '已取消'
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
  let customColors: Partial<ThemeColors> | null = null
  let themeWarning: string | null = null

  function colors(): ThemeColors {
    return {
      ...(tuiConfig.theme === 'mono' ? MONO_COLORS : CLAUDE_COLORS),
      ...(customColors ?? {}),
    }
  }

  function refreshTheme(): void {
    const theme = loadThemeFile(tuiConfig.themeFile)
    customColors = theme.colors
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
  const startupWarning = [warning, themeWarning].filter((value) => value !== null).join('；')
  if (startupWarning.length > 0) {
    state = applyEvent(state, { type: 'system', text: startupWarning })
  }

  let editor = createEditor(loadHistory())
  let active: AbortController | null = null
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
  let usageOpen = false
  let usageYear = new Date().getFullYear()
  let usageMonth = new Date().getMonth() + 1
  let usageSelected = ''
  let usageView: 'month' | 'day' = 'month'
  let usageCells: readonly UsageCalendarCell[] = []
  let settingsTab = 0
  let sessionsOpen = false
  let sessionIndex = 0
  let sessionChoices: SessionSummary[] = []
  let sessionVisible: SessionSummary[] = []
  let sessionSearch = ''
  let sessionSearchActive = false
  let providerOpen = false
  let providerIndex = 0
  let providerPresets: Preset[] = []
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
    readonly allowInput: boolean
    readonly secret: boolean
    readonly keepInput: boolean
  } | null = null
  let askEditor = createInlineInput()
  let askIndex = 0
  let askPreviousMode: 'inline' | 'fullscreen' = 'fullscreen'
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
  let setupFieldsMeta: SetupField[] = []
  let setupValues: Record<string, string> = {}
  let setupPresetIndex = 0
  let setupFieldIndex = 0
  let setupPhase: 'provider' | 'credentials' | 'testing' | 'failed' = 'provider'
  let setupMessage: string | null = null
  let trustIndex = 0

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
    },
  })

  function applyTuiConfig(patch: Partial<TuiConfig>): void {
    tuiConfig = saveTuiConfig(patch)
    refreshTheme()
    renderer.update({
      colors: colors(),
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
      },
    })
  }

  function set(event: ViewEvent): void {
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

  let animationFrame = 0
  setInterval(() => {
    if (state.mode !== 'fullscreen' || state.setup !== null) return
    if (active === null && effort !== 'high') return
    if (!colorEnabled()) return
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
    cancelIdleRecap()
    renderer.close()
    runtime.close()
    process.exit(0)
  }

  function askApproval(reason: string, modal: ViewModal): Promise<boolean> {
    set({ type: 'scroll', scroll: 0 })
    set({
      type: 'modal',
      modal: {
        ...modal,
        lines: [...modal.lines, '', `${reason}：按 y 允许并记住本次会话，其它键取消`],
      },
    })
    return new Promise((resolve) => {
      approval = resolve
    })
  }

  async function runTurn(text: string): Promise<void> {
    let step = 0
    let answerId = `a-${Date.now()}`
    let thinkingId = `t-${answerId}`
    const started = Date.now()
    lastAnswer = ''
    let tokens = 0
    let reported = 0
    let failed = false
    let answerText = ''

    set({ type: 'user', text })
    if (tuiConfig.scrollOnSend === 'on') set({ type: 'scroll', scroll: 0 })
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
          reported += usage.outputTokens
          set(usage)
          if (reported > 0) {
            tokens = reported
            set({ type: 'status', status: { tokens: reported } })
          }
        },
        (name, output) => {
          set({ type: 'tool', title: name, text: output })
          set({ type: 'assistant.end', id: answerId })
          set({ type: 'thinking.end', id: thinkingId })
          step += 1
          answerId = `a-${Date.now()}-${step}`
          thinkingId = `t-${answerId}`
          answerText = ''
          lastAnswer = ''
        },
        (ask) => openAsk(ask),
        autocompact,
        controller.signal,
      )
      set({ type: 'assistant.end', id: answerId })
      set({ type: 'thinking.end', id: thinkingId })
    } catch (error) {
      failed = true
      const message = messageOf(error)

      if (needsConfig(message)) {
        await beginSetup(text)
        return
      }

      set({ type: 'system', text: `出错了：${message}` })
    } finally {
      clearInterval(ticker)
      if (askData !== null) closeAsk()
      active = null
      set({ type: 'status', status: { elapsedMs: 0, tokens: 0 } })
      set({ type: 'busy', busy: false })
      if (state.setup === null && !failed) scheduleIdleRecap()
      if (tuiConfig.notify === 'on') process.stdout.write('\x07')
      if (!failed)
        set({
          type: 'system',
          text: fillTemplate(tuiConfig.workedFormat, {
            duration: formatDuration(Date.now() - started),
            tokens: formatTokens(tokens),
          }),
        })
      void refreshPlugins()
    }
  }

  function setupView(): ViewSetup {
    return {
      phase: setupPhase,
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
      const presets = (await setup.call('presets', {})) as Preset[]
      setupPresets = Array.isArray(presets) && presets.length > 0 ? presets : [
        { id: 'custom', label: '自定义', baseUrl: '', model: '' },
      ]
    } catch {
      // 老版本引导没有预设；退回自定义输入
      setupPresets = [{ id: 'custom', label: '自定义', baseUrl: '', model: '' }]
    }

    setupFieldsMeta = await setupFields()
    const stored = (await settings.call('all', {})) as Record<string, string>
    setupValues = {}
    for (const field of setupFieldsMeta) setupValues[field.key] = stored[field.key] ?? ''
    setupPresetIndex = 0
    setupFieldIndex = 0
    setupPhase = 'provider'
    setupMessage = null
    editor = createEditor()
    set({ type: 'input', text: '' })
    set({ type: 'cursor', cursor: 0 })
    publishSetup()
  }

  function cancelSetup(): void {
    retryText = null
    set({ type: 'setup', setup: null })
    set({ type: 'system', text: '已跳过配置，随时 /setup 重新开始' })
  }

  function backSetup(): void {
    if (setupPhase === 'provider') {
      cancelSetup()
      return
    }

    if (setupPhase === 'failed') {
      setupPhase = 'credentials'
      setupFieldIndex = Math.max(0, setupFieldsMeta.length - 1)
      setupMessage = null
      loadSetupField()
      publishSetup()
      return
    }

    if (setupPhase === 'credentials') {
      if (setupFieldIndex > 0) {
        setupFieldIndex -= 1
        loadSetupField()
        publishSetup()
        return
      }
      setupPhase = 'provider'
      setupMessage = null
      editor = createEditor()
      set({ type: 'input', text: '' })
      publishSetup()
    }
  }

  function choosePreset(): void {
    const preset = setupPresets[setupPresetIndex]
    if (preset !== undefined && preset.id !== 'custom') {
      for (const field of setupFieldsMeta) {
        if (field.key === 'model.baseUrl') setupValues[field.key] = preset.baseUrl
        if (field.key === 'model.model') setupValues[field.key] = preset.model
      }
    }

    setupPhase = 'credentials'
    setupFieldIndex = 0
    setupMessage = null
    loadSetupField()
    publishSetup()
  }

  function advanceSetupField(value: string): void {
    const field = setupFieldsMeta[setupFieldIndex]
    if (field === undefined) return

    const trimmed = value.trim()
    if (trimmed.length === 0) {
      setupMessage = `${field.label} 不能为空`
      publishSetup()
      return
    }

    setupMessage = null
    setupValues[field.key] = trimmed

    if (setupFieldIndex < setupFieldsMeta.length - 1) {
      setupFieldIndex += 1
      loadSetupField()
      publishSetup()
      return
    }

    void startSetupTest()
  }

  async function startSetupTest(): Promise<void> {
    setupPhase = 'testing'
    setupMessage = '最多等 15 秒'
    publishSetup()

    try {
      await setup.call('submit', setupValues)
      await testConnection(model)
      await settings.call('set', { key: 'model.verified', value: 'true' })
      const stored = (await settings.call('all', {})) as Record<string, string>
      prices = pricesFrom(process.env, stored)
      modelName = process.env['XATION_MODEL'] ?? setupValues['model.model'] ?? ''
      set({ type: 'setup', setup: null })
      set({ type: 'status', status: { model: modelName } })

      const retry = retryText
      retryText = null
      if (retry !== null) void runTurn(retry)
    } catch (error) {
      setupPhase = 'failed'
      setupPresetIndex = 0
      setupMessage = messageOf(error)
      publishSetup()
    }
  }

  function settingItems(): SettingItem[] {
    const recapProvider = settingsValues['recap.provider'] ?? 'current'
    const provider = settingsValues['approver.provider'] ?? 'current'
    return [
      { key: 'notify', label: '响铃', kind: 'boolean' },
      { key: 'scrollOnSend', label: '发送后回到底部', kind: 'boolean' },
      {
        key: 'panelHeight',
        label: '弹窗行数',
        kind: 'choice',
        values: ['6', '8', '12', '16'],
      },
      {
        key: 'scrollbar',
        label: '滚动条',
        kind: 'choice',
        values: ['always', 'overflow', 'scrolling', 'hidden'],
      },
      {
        key: 'suggestionLimit',
        label: '补全条数',
        kind: 'choice',
        values: ['4', '6', '8', '12', '16'],
      },
      { key: 'recap.enabled', label: '自动回顾', kind: 'boolean' },
      {
        key: 'recap.provider',
        label: '回顾模型',
        kind: 'choice',
        values: ['current', 'endpoint'],
      },
      ...(recapProvider === 'endpoint'
        ? [
            { key: 'recap.baseUrl' as const, label: '回顾地址', kind: 'text' as const },
            { key: 'recap.model' as const, label: '回顾模型名', kind: 'text' as const },
            { key: 'recap.apiKey' as const, label: '回顾密钥', kind: 'secret' as const },
          ]
        : []),
      {
        key: 'approver.provider',
        label: '审批器',
        kind: 'choice',
        values: ['current', 'endpoint', 'allow-all', 'ask'],
      },
      ...(provider === 'endpoint'
        ? [
            { key: 'approver.baseUrl' as const, label: '审批器地址', kind: 'text' as const },
            { key: 'approver.model' as const, label: '审批器模型', kind: 'text' as const },
            { key: 'approver.apiKey' as const, label: '审批器密钥', kind: 'secret' as const },
          ]
        : []),
      ...settingsSchema,
    ]
  }

  function settingsTabs(): readonly string[] {
    return ['通用', '回顾', '审批', '插件']
  }

  function settingsItemsForTab(): SettingItem[] {
    const all = settingItems()
    if (settingsTab === 0) {
      return all.filter((item) =>
        ['notify', 'scrollOnSend', 'suggestionLimit', 'panelHeight', 'scrollbar'].includes(item.key),
      )
    }
    if (settingsTab === 1) return all.filter((item) => item.key.startsWith('recap.'))
    if (settingsTab === 2) return all.filter((item) => item.key.startsWith('approver.'))
    return all.filter(
      (item) =>
        !['notify', 'scrollOnSend', 'suggestionLimit', 'panelHeight', 'scrollbar'].includes(item.key) &&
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
    if (item.key === 'notify') return tuiConfig.notify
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
    const value = settingValue(item)
    if (item.kind === 'secret') return value.length > 0 ? '（已设置）' : '（空）'
    return value.length > 0 ? value : '（空）'
  }

  function settingsModal(): void {
    const items = settingsVisibleItems()
    settingsIndex = clampSelect(settingsIndex, items.length)
    const theme = createTheme(colorEnabled(), colors())
    const editing = settingsEdit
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
            prefix: `${items[settingsIndex]?.label.padEnd(8) ?? ''} `,
          }
    const rows = selectRows(
      {
        options: items.map((item) => ({
          label: `${item.label.padEnd(8, ' ')} ${settingDisplay(item)}`,
        })),
        index: settingsIndex,
        showSelection: settingsFocus === 'content',
        ...(input === undefined ? {} : { input, inputIndex: settingsIndex }),
      },
      theme,
    )
    const lines = [
      ...rows.map((row) => row.text),
      editing !== null
        ? 'Enter 保存 · Esc 取消'
        : settingsFocus === 'tabs'
          ? '←→ 标签 · ↓ 搜索 · Enter 列表 · Esc 关闭'
          : settingsFocus === 'search'
            ? '输入筛选 · ↑ 标签 · ↓ 列表 · Esc 返回'
            : '↑↓ 选择 · ←→ 改值 · Enter 编辑 · ↑ 搜索 · Esc 关闭',
    ]
    set({
      type: 'modal',
      modal: {
        title: '设置',
        lines,
        selectCount: items.length,
        tabs: settingsTabs(),
        tabIndex: settingsTab,
        tabFocus: settingsFocus,
        search: settingsSearch,
        searchActive: settingsFocus === 'search',
        searchPlaceholder: '搜索设置',
        pinned: 3,
        reserve: 1,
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
      set({ type: 'system', text: `读取设置失败：${messageOf(error)}` })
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
      set({ type: 'system', text: `读取插件配置失败：${messageOf(error)}` })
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
    return filterPanelLines((text ?? '没有内容').split('\n'), infoSearch)
  }

  function infoHint(): string {
    if (infoFocus === 'tabs') return '←→ 切标签 · ↓ 搜索 · Enter 内容 · Esc 关闭'
    if (infoFocus === 'search') {
      return '输入筛选 · ↑ 标签 · ↓ 内容 · Esc 返回 · Ctrl+U 清空'
    }
    return '↑↓ 滚动 · ↑ 搜索 · Enter 刷新 · Esc 关闭'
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
  ): void {
    if (infoFocus !== 'search' && key.type === 'text' && key.text === '/') {
      infoFocusBeforeSearch = infoFocus === 'content' ? 'content' : 'tabs'
      infoFocus = 'search'
      binding.render()
      return
    }

    if (infoFocus === 'search') {
      if (key.type === 'escape') {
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
    const tabs = ['概览', '版本']
    statusIndex = clampSelect(statusIndex, tabs.length)
    const detail = statusTexts[statusIndex] ?? '没有内容'
    set({
      type: 'modal',
      modal: {
        title: '状态',
        lines: [...infoLines(detail), infoHint()],
        tabs,
        tabIndex: statusIndex,
        tabFocus: infoFocus,
        search: infoSearch,
        searchActive: infoFocus === 'search',
        searchPlaceholder: '搜索当前标签',
        pinned: 3,
        reserve: 1,
      },
    })
    statusOpen = true
  }

  async function loadStatus(): Promise<void> {
    try {
      const [overview, version] = await Promise.all([
        executeCommand('/status', async () => true),
        executeCommand('/version', async () => true),
      ])
      statusTexts = [overview ?? '状态不可用', version ?? '版本不可用']
      if (statusOpen) statusModal()
    } catch (error) {
      statusTexts = [`读取状态失败：${messageOf(error)}`]
      if (statusOpen) statusModal()
    }
  }

  async function openStatus(startIndex = 0): Promise<void> {
    panelScrollBefore = state.scroll
    statusOpen = true
    statusIndex = startIndex
    infoFocus = 'tabs'
    infoFocusBeforeSearch = 'tabs'
    infoSearch = ''
    statusTexts = []
    set({ type: 'scroll', scroll: 0 })
    set({ type: 'modal', modal: { title: '状态', lines: ['读取状态…'] } })
    await loadStatus()
  }

  function handleStatusKey(key: Key): void {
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
    })
  }

  function pluginsModal(): void {
    const tabs = ['已安装', '运行', '错误']
    pluginsIndex = clampSelect(pluginsIndex, tabs.length)
    const detail = pluginsTexts[pluginsIndex] ?? '没有内容'
    set({
      type: 'modal',
      modal: {
        title: '插件',
        lines: [...infoLines(detail), infoHint()],
        tabs,
        tabIndex: pluginsIndex,
        tabFocus: infoFocus,
        search: infoSearch,
        searchActive: infoFocus === 'search',
        searchPlaceholder: '搜索当前标签',
        pinned: 3,
        reserve: 1,
      },
    })
    pluginsOpen = true
  }

  async function loadPlugins(): Promise<void> {
    try {
      const installed = listInstalled()
      const status = await pluginStatus()
      const details = await pluginDetails()
      const failed = status.filter((plugin) => plugin.state !== 'active')
      pluginsTexts = [
        installed.length > 0
          ? installed.map((plugin) => `${plugin.name}@${plugin.version}`).join('\n')
          : '没有安装插件',
        details.length > 0 ? details.join('\n') : '没有运行中的插件',
        failed.length > 0
          ? failed
              .map(
                (plugin) =>
                  `${plugin.name} ${plugin.state}${(plugin.reason ?? '').length > 0 ? `\n  ${plugin.reason}` : ''}`,
              )
              .join('\n')
          : '没有异常插件',
      ]
      if (pluginsOpen) pluginsModal()
    } catch (error) {
      pluginsTexts = [`读取插件失败：${messageOf(error)}`]
      if (pluginsOpen) pluginsModal()
    }
  }

  async function openPlugins(): Promise<void> {
    panelScrollBefore = state.scroll
    pluginsOpen = true
    pluginsIndex = 0
    infoFocus = 'tabs'
    infoFocusBeforeSearch = 'tabs'
    infoSearch = ''
    pluginsTexts = []
    set({ type: 'scroll', scroll: 0 })
    set({ type: 'modal', modal: { title: '插件', lines: ['读取插件…'] } })
    await loadPlugins()
  }

  function handlePluginsKey(key: Key): void {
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
    })
  }

  function mcpModal(): void {
    const tabs = ['服务器', '工具', '配置', '警告']
    mcpIndex = clampSelect(mcpIndex, tabs.length)
    const detail = mcpTexts[mcpIndex] ?? '没有内容'
    set({
      type: 'modal',
      modal: {
        title: 'MCP',
        lines: [...infoLines(detail), infoHint()],
        tabs,
        tabIndex: mcpIndex,
        tabFocus: infoFocus,
        search: infoSearch,
        searchActive: infoFocus === 'search',
        searchPlaceholder: '搜索当前标签',
        pinned: 3,
        reserve: 1,
      },
    })
    mcpOpen = true
  }

  async function loadMcp(): Promise<void> {
    try {
      const sources = (await tools.call('sources', {})) as unknown
      const entry = mcpSource(sources)
      if (entry === undefined) {
        mcpTexts = [
          'MCP 插件没有安装；安装 tool-mcp',
          '没有 MCP 工具',
          '没有配置文件',
          '没有警告',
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
            : '没有配置服务器',
          toolsList.length > 0 ? toolsList.join('\n') : '没有 MCP 工具',
          files.length > 0 ? files.join('\n') : '没有配置文件',
          warnings.length > 0 ? warnings.join('\n') : '没有警告',
        ]
      }
      if (mcpOpen) mcpModal()
    } catch (error) {
      mcpTexts = [`读取 MCP 失败：${messageOf(error)}`]
      if (mcpOpen) mcpModal()
    }
  }

  async function openMcp(): Promise<void> {
    panelScrollBefore = state.scroll
    mcpOpen = true
    mcpIndex = 0
    infoFocus = 'tabs'
    infoFocusBeforeSearch = 'tabs'
    infoSearch = ''
    mcpTexts = []
    set({ type: 'scroll', scroll: 0 })
    set({ type: 'modal', modal: { title: 'MCP', lines: ['读取 MCP…'] } })
    await loadMcp()
  }

  function handleMcpKey(key: Key): void {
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
    })
  }

  function contextModal(): void {
    const tabs = ['占用', '明细']
    contextIndex = clampSelect(contextIndex, tabs.length)
    const detail = contextTexts[contextIndex] ?? '没有内容'
    set({
      type: 'modal',
      modal: {
        title: '上下文',
        lines: [...infoLines(detail), infoHint()],
        tabs,
        tabIndex: contextIndex,
        tabFocus: infoFocus,
        search: infoSearch,
        searchActive: infoFocus === 'search',
        searchPlaceholder: '搜索当前标签',
        pinned: 3,
        reserve: 1,
      },
    })
    contextOpen = true
  }

  async function loadContext(): Promise<void> {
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
      contextTexts = [`读取上下文失败：${messageOf(error)}`]
      if (contextOpen) contextModal()
    }
  }

  async function openContext(): Promise<void> {
    panelScrollBefore = state.scroll
    contextOpen = true
    contextIndex = 0
    infoFocus = 'tabs'
    infoFocusBeforeSearch = 'tabs'
    infoSearch = ''
    contextTexts = []
    set({ type: 'scroll', scroll: 0 })
    set({ type: 'modal', modal: { title: '上下文', lines: ['读取上下文…'] } })
    await loadContext()
  }

  function handleContextKey(key: Key): void {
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
    })
  }

  function setUsageModal(panel: UsageCalendarPanel): void {
    usageCells = panel.cells
    const selectedRow = panel.cells.find((cell) => cell.date === usageSelected)?.row ?? 0
    set({
      type: 'scroll',
      scroll: Math.max(0, selectedRow - Math.max(1, tuiConfig.panelHeight) + 1),
    })
    set({
      type: 'modal',
      modal: {
        title: panel.title,
        lines: [...panel.lines, panel.hint],
        pinned: 1,
        reserve: 1,
        cells: panel.cells.map((cell, index) => ({
          index,
          row: cell.row,
          start: 2 + cell.col * 4,
          end: 2 + cell.col * 4 + 3,
        })),
      },
    })
  }

  async function loadUsageMonth(): Promise<void> {
    if (usageCalendar === null) {
      set({
        type: 'system',
        text: '没有安装用量日历插件；安装 usage-calendar 后可用 /usage',
      })
      return
    }
    try {
      const raw = await usageCalendar.call('calendar', {
        year: usageYear,
        month: usageMonth,
        selected: usageSelected,
      })
      const panel = asUsageCalendarPanel(raw)
      if (panel === null) throw new Error('日历插件返回的形状不对')
      setUsageModal(panel)
      usageOpen = true
    } catch (error) {
      set({ type: 'system', text: `读取用量日历失败：${messageOf(error)}` })
    }
  }

  async function openUsage(): Promise<void> {
    if (usageCalendar === null) {
      set({
        type: 'system',
        text: '没有安装用量日历插件；安装 usage-calendar 后可用 /usage',
      })
      return
    }
    panelScrollBefore = state.scroll
    const now = new Date()
    usageYear = now.getFullYear()
    usageMonth = now.getMonth() + 1
    usageSelected = `${usageYear}-${String(usageMonth).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    usageView = 'month'
    set({ type: 'scroll', scroll: 0 })
    await loadUsageMonth()
  }

  async function openUsageDay(date: string): Promise<void> {
    if (usageCalendar === null) return
    try {
      const raw = await usageCalendar.call('details', { date })
      const panel = asUsageDetailPanel(raw)
      if (panel === null) throw new Error('明细插件返回的形状不对')
      usageView = 'day'
      usageSelected = date
      set({
        type: 'modal',
        modal: {
          title: panel.title,
          lines: [...panel.lines, panel.hint],
          pinned: 1,
          reserve: 1,
        },
      })
    } catch (error) {
      set({ type: 'system', text: `读取用量明细失败：${messageOf(error)}` })
    }
  }

  function moveUsageSelection(days: number): void {
    const [yearPart, monthPart, dayPart] = usageSelected.split('-')
    const year = Number(yearPart)
    const month = Number(monthPart)
    const day = Number(dayPart)
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return
    const next = new Date(year, month - 1, day)
    next.setDate(next.getDate() + days)
    if (next.getFullYear() !== usageYear || next.getMonth() + 1 !== usageMonth) return
    usageSelected = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`
    void loadUsageMonth()
  }

  function shiftUsageMonth(delta: number): void {
    const next = new Date(usageYear, usageMonth - 1 + delta, 1)
    usageYear = next.getFullYear()
    usageMonth = next.getMonth() + 1
    usageSelected = `${usageYear}-${String(usageMonth).padStart(2, '0')}-01`
    void loadUsageMonth()
  }

  function closeUsage(): void {
    usageOpen = false
    set({ type: 'modal', modal: null })
    set({ type: 'scroll', scroll: panelScrollBefore })
  }

  function handleUsageKey(key: Key): void {
    if (usageView === 'day') {
      if (key.type === 'escape') {
        usageView = 'month'
        void loadUsageMonth()
      }
      return
    }
    if (key.type === 'escape') {
      closeUsage()
      return
    }
    if (key.type === 'left') {
      moveUsageSelection(-1)
      return
    }
    if (key.type === 'right') {
      moveUsageSelection(1)
      return
    }
    if (key.type === 'up') {
      moveUsageSelection(-7)
      return
    }
    if (key.type === 'down') {
      moveUsageSelection(7)
      return
    }
    if (key.type === 'pageup' || (key.type === 'text' && key.text === '[')) {
      shiftUsageMonth(-1)
      return
    }
    if (key.type === 'pagedown' || (key.type === 'text' && key.text === ']')) {
      shiftUsageMonth(1)
      return
    }
    if (key.type === 'enter') {
      void openUsageDay(usageSelected)
    }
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
    const messages: ViewMessage[] = []

    records.forEach((record, index) => {
      if (record.role === 'assistant' && record.content.length === 0) return
      const base = { id: `history-${index}`, text: record.content, done: true }
      if (record.role === 'tool') {
        messages.push({ ...base, role: 'tool', title: record.toolName ?? '工具' })
        return
      }
      if (record.role === 'system') {
        messages.push({ ...base, role: 'system' })
        return
      }
      messages.push({ ...base, role: record.role })
    })

    return messages
  }

  function sessionLabel(summary: SessionSummary): string {
    const preview = summary.preview.length > 0 ? `  ${summary.preview}` : ''
    const storage = summary.storage === undefined ? '' : `[${storageLabel(summary.storage)}] `
    return `${storage}${summary.id}  ${summary.messages} 条${preview}`
  }

  function sessionsModal(): void {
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
      },
      theme,
    )
    const lines = [
      ...rows.map((row) => row.text),
      sessionSearchActive
        ? '输入筛选 · ↓ 列表 · Esc 返回'
        : '↑↓ 选择 · Enter 恢复 · / 搜索 · Esc 关闭',
    ]
    set({
      type: 'modal',
      modal: {
        title: '会话',
        lines,
        selectCount: rows.length,
        selectIndices: rows.map((row) => row.index),
        search: sessionSearch,
        searchActive: sessionSearchActive,
        searchPlaceholder: '搜索会话',
        pinned: 2,
        reserve: 1,
        ensureVisible: sessionIndex,
      },
    })
    sessionsOpen = true
  }

  async function openSessions(): Promise<void> {
    try {
      const list = (await loop.call('sessions', {})) as SessionSummary[]
      if (!Array.isArray(list) || list.length === 0) {
        set({ type: 'system', text: '还没有保存的会话' })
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
      set({ type: 'system', text: `读取会话失败：${messageOf(error)}` })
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
      text: when.length > 0 ? `回顾（${when}）：${recap.text}` : `回顾：${recap.text}`,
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

      const text = await generateRecapText()
      if (text === null || active !== null) return

      const after = (await loop.call('sessionInfo', {})) as {
        id?: string
        messages?: number
      }
      if ((after.id ?? '') !== id || (after.messages ?? 0) !== messages) return

      saveRecap(xationHome(), id, messages, text)
      set({ type: 'system', text: `回顾：${text}` })
    } catch (error) {
      set({ type: 'system', text: `自动回顾失败：${messageOf(error)}` })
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
      set({ type: 'system', text: '正在回答，等这一轮结束再恢复会话' })
      return
    }

    try {
      const data = (await loop.call('resume', input)) as SessionRecords
      sessionsOpen = false
      lastAnswer = ''
      set({ type: 'modal', modal: null })
      set({ type: 'history', messages: historyMessages(data.records) })
      set({
        type: 'usage',
        inputTokens: 0,
        outputTokens: 0,
        contextWindow: 0,
        sessionTokens: 0,
      })
      set({ type: 'system', text: `已恢复会话 ${data.id}` })
      showStoredRecap(data.id)
    } catch (error) {
      set({ type: 'system', text: `恢复失败：${messageOf(error)}` })
    }
  }

  function chooseSession(index: number): void {
    const summary = sessionVisible[clampSelect(index, sessionVisible.length)]
    if (summary === undefined) return
    sessionsOpen = false
    set({ type: 'modal', modal: null })
    void resumeSession({ sessionId: summary.id })
  }

  function handleSessionsKey(key: Key): void {
    if (sessionSearchActive) {
      if (key.type === 'escape') {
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

    if (key.type === 'escape') {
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
    return `${when}${preview.length > 0 ? preview : '（空消息）'}`
  }

  function rewindModal(): void {
    const theme = createTheme(colorEnabled(), colors())
    const rows = selectRows(
      {
        options: rewindChoices.map((choice) => ({ label: rewindLabel(choice.record) })),
        index: rewindIndex,
      },
      theme,
    )
    const lines = [...rows.map((row) => row.text), '↑↓ 选择 · Enter 继续 · Esc 关闭']
    set({
      type: 'modal',
      modal: {
        title: '回退到',
        lines,
        selectCount: rewindChoices.length,
        pinned: 1,
        reserve: 1,
        ensureVisible: rewindIndex,
      },
    })
    rewindOpen = true
  }

  async function openRewind(): Promise<void> {
    if (active !== null) {
      set({ type: 'system', text: '正在回答，等这一轮结束再回退' })
      return
    }

    try {
      const records = (await loop.call('history', {})) as SessionRecord[]
      rewindChoices = records
        .map((record, index) => ({ index, record }))
        .filter((entry) => entry.record.role === 'user')
      if (rewindChoices.length === 0) {
        set({ type: 'system', text: '还没有可回退的用户消息' })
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
      set({ type: 'system', text: `读取会话失败：${messageOf(error)}` })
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
    const theme = createTheme(colorEnabled(), colors())
    const rows = selectRows(
      {
        options: REWIND_ACTIONS.map((action) => ({ label: action.label })),
        index: rewindActionIndex,
      },
      theme,
    )
    const lines = [...rows.map((row) => row.text), '↑↓ 选择 · Enter 执行 · Esc 返回']
    set({
      type: 'modal',
      modal: {
        title: '回退方式',
        lines,
        selectCount: REWIND_ACTIONS.length,
        pinned: 1,
        reserve: 1,
        ensureVisible: rewindActionIndex,
      },
    })
  }

  function handleRewindKey(key: Key): void {
    if (key.type === 'escape') {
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

  function handleRewindActionKey(key: Key): void {
    if (key.type === 'escape') {
      rewindActionOpen = false
      rewindOpen = true
      rewindModal()
      return
    }
    if (key.type === 'up' || key.type === 'down') {
      rewindActionIndex = moveSelect(
        rewindActionIndex,
        key.type === 'up' ? -1 : 1,
        REWIND_ACTIONS.length,
      )
      rewindActionModal()
      return
    }
    if (key.type === 'enter') {
      const action = REWIND_ACTIONS[rewindActionIndex]
      if (action !== undefined) void executeRewind(action.mode)
    }
  }

  async function executeRewind(mode: RewindMode): Promise<void> {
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
          messages.push('文件未回退：这条消息没有时间戳')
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
        lastAnswer = ''
        set({ type: 'history', messages: historyMessages(result.records) })
        set({
          type: 'usage',
          inputTokens: 0,
          outputTokens: 0,
          contextWindow: 0,
          sessionTokens: 0,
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
            ? `已回退 ${result.dropped} 条并生成分支摘要（新会话 ${result.id}）`
            : `已回退 ${result.dropped} 条${summarize ? '，摘要失败' : ''}（新会话 ${result.id}）`,
        )
      }

      set({ type: 'system', text: messages.join('\n') })
    } catch (error) {
      set({ type: 'system', text: `回退失败：${messageOf(error)}` })
    }
  }

  async function doClear(storage?: string): Promise<void> {
    try {
      const result = (await loop.call(
        'clear',
        storage === undefined ? {} : { storage },
      )) as { id: string }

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
        text: `已开始新会话 ${result.id}${storage === undefined ? '' : `（${storageLabel(storage)}）`}`,
      })
    } catch (error) {
      set({ type: 'system', text: `新建会话失败：${messageOf(error)}` })
    }
  }

  async function doConvert(sessionId: string, storage: string): Promise<void> {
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
          ? `已把会话 ${sessionId} 从 ${storageLabel(result.from)} 转到 ${storageLabel(result.to)}（${result.records} 条；树转线性只保留当前分支）`
          : `会话 ${sessionId} 已经使用 ${storageLabel(result.to)}`,
      })
    } catch (error) {
      set({ type: 'system', text: `转换失败：${messageOf(error)}` })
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
    const theme = createTheme(colorEnabled(), colors())
    const rows = selectRows(
      {
        options: storageChoices.map((name) => ({ label: storageLabel(name) })),
        index: storageIndex,
      },
      theme,
    )
    const lines = [...rows.map((row) => row.text), '↑↓ 选择 · Enter 确认 · Esc 取消']
    set({
      type: 'modal',
      modal: {
        title: storageAction?.type === 'convert' ? '转换到' : '新会话存储',
        lines,
        selectCount: storageChoices.length,
        pinned: 1,
        reserve: 1,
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
          text: '没有安装会话存储插件；安装 session-jsonl 或 session-tree',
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
      set({ type: 'system', text: `读取存储列表失败：${messageOf(error)}` })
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

  function handleStorageKey(key: Key): void {
    if (key.type === 'escape') {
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
          text: '没有安装会话存储插件；安装 session-jsonl 或 session-tree',
        })
        return
      }
      set({
        type: 'system',
        text: [
          `可用：${available.map(storageLabel).join('、')}`,
          `默认：${storageLabel(info.default ?? '')}`,
          `当前会话：${current.storage === null || current.storage === undefined ? '未知' : storageLabel(current.storage)}`,
        ].join('\n'),
      })
    } catch (error) {
      set({ type: 'system', text: `读取存储列表失败：${messageOf(error)}` })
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
      set({ type: 'system', text: '没有可转换的会话' })
      return
    }
    if (storage.length === 0) {
      await openStorageChoice({ type: 'convert', sessionId })
      return
    }
    await doConvert(sessionId, storage)
  }

  function providerModal(): void {
    const theme = createTheme(colorEnabled(), colors())
    const rows = selectRows(
      {
        options: providerPresets.map((preset) => ({
          label: preset.label,
          description: preset.baseUrl.length > 0 ? `${preset.baseUrl}  ${preset.model}` : '',
        })),
        index: providerIndex,
      },
      theme,
    )
    const lines = [...rows.map((row) => row.text), '↑↓ 选择 · Enter 选择 · Esc 关闭']
    set({
      type: 'modal',
      modal: {
        title: '提供商',
        lines,
        selectCount: providerPresets.length,
        pinned: 1,
        reserve: 1,
        ensureVisible: providerIndex,
      },
    })
    providerOpen = true
  }

  async function openProviderPicker(): Promise<void> {
    try {
      const presets = (await setup.call('presets', {})) as Preset[]
      providerPresets =
        Array.isArray(presets) && presets.length > 0
          ? presets
          : [{ id: 'custom', label: '自定义', baseUrl: '', model: '' }]
      providerIndex = 0
      settingsOpen = false
      sessionsOpen = false
      providerModal()
    } catch (error) {
      set({ type: 'system', text: `读取提供商失败：${messageOf(error)}` })
    }
  }

  async function applyProvider(preset: Preset): Promise<void> {
    try {
      await settings.call('set', { key: 'model.baseUrl', value: preset.baseUrl })
      await settings.call('set', { key: 'model.model', value: preset.model })
      await settings.call('set', { key: 'model.verified', value: 'false' })
      modelName = preset.model
      set({ type: 'status', status: { model: modelName } })
      await refreshEffortLevels()
      set({ type: 'effort', effort })
      set({
        type: 'system',
        text: `已选择提供商 ${preset.label}；/connect 设置密钥`,
      })
    } catch (error) {
      set({ type: 'system', text: `保存提供商失败：${messageOf(error)}` })
    }
  }

  async function connectFlow(initial?: {
    readonly baseUrl?: string
    readonly model?: string
  }): Promise<void> {
    const stored = (await settings.call('all', {})) as Record<string, string>
    const baseUrl = await promptText(
      'API 地址',
      initial?.baseUrl ?? stored['model.baseUrl'] ?? '',
    )
    if (baseUrl === null) return

    const apiKey = await promptText('API 密钥', stored['model.apiKey'] ?? '', true)
    if (apiKey === null) return

    const modelValue = await promptText(
      '模型名',
      initial?.model ?? stored['model.model'] ?? '',
    )
    if (modelValue === null) return

    try {
      await settings.call('set', { key: 'model.baseUrl', value: baseUrl.trim() })
      await settings.call('set', { key: 'model.apiKey', value: apiKey.trim() })
      await settings.call('set', { key: 'model.model', value: modelValue.trim() })
      modelName = modelValue.trim()
      set({ type: 'status', status: { model: modelName } })
      await refreshEffortLevels()
      set({ type: 'effort', effort })
      await testConnection(model)
      await settings.call('set', { key: 'model.verified', value: 'true' })
      prices = pricesFrom(process.env, (await settings.call('all', {})) as Record<string, string>)
      set({ type: 'system', text: '连接成功，模型配置已保存' })
    } catch (error) {
      await settings.call('set', { key: 'model.verified', value: 'false' }).catch(() => undefined)
      set({ type: 'system', text: `连接失败：${messageOf(error)}` })
    }
  }

  function chooseProvider(index: number): void {
    const preset = providerPresets[clampSelect(index, providerPresets.length)]
    if (preset === undefined) return
    providerOpen = false
    set({ type: 'modal', modal: null })
    if (preset.id === 'custom' || preset.baseUrl.length === 0) {
      void connectFlow({ baseUrl: preset.baseUrl, model: preset.model })
      return
    }
    void applyProvider(preset)
  }

  function handleProviderKey(key: Key): void {
    if (key.type === 'escape') {
      providerOpen = false
      set({ type: 'modal', modal: null })
      return
    }
    if (key.type === 'up' || key.type === 'down') {
      providerIndex = moveSelect(providerIndex, key.type === 'up' ? -1 : 1, providerPresets.length)
      providerModal()
      return
    }
    if (key.type === 'enter') chooseProvider(providerIndex)
  }

  function saveSetting(patch: Partial<TuiConfig>): void {
    try {
      applyTuiConfig(patch)
    } catch (error) {
      set({ type: 'system', text: `保存失败：${messageOf(error)}` })
    }
  }

  async function saveStored(key: string, value: string): Promise<void> {
    try {
      await settings.call('set', { key, value })
      settingsValues[key] = value
    } catch (error) {
      set({ type: 'system', text: `保存设置失败：${messageOf(error)}` })
    }
  }

  async function cycleSetting(item: SettingItem, delta: number): Promise<void> {
    if (item.kind === 'boolean') {
      if (item.key === 'notify') {
        saveSetting({ notify: tuiConfig.notify === 'on' ? 'off' : 'on' })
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

  function handleSettingsKey(key: Key): void {
    if (settingsEdit !== null) {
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

    if (key.type === 'escape' && settingsFocus !== 'search') {
      closeSettings()
      return
    }

    if (settingsFocus === 'search') {
      if (key.type === 'escape') {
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
    mode = String(await policy.call('setMode', { mode: next }))
    set({ type: 'status', status: { mode } })
  }

  async function cycleEffort(): Promise<void> {
    const order: Array<EffortLevel | 'off'> = ['off', ...effortLevels]
    const current: EffortLevel | 'off' = effort ?? 'off'
    const index = order.indexOf(current)
    const next = order[(index + 1) % order.length] ?? 'off'
    await saveEffort(next === 'off' ? null : next, false)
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
        set({ type: 'system', text: value === null ? 'effort 已关闭' : `effort 已设为 ${value}` })
      }
    } catch (error) {
      set({ type: 'system', text: `保存失败：${messageOf(error)}` })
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
    const report = buildContextReport({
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
    })

    return settingsWarning
      ? {
          occupancy: [...report.occupancy, '读取自动压缩设置失败，按默认值显示'],
          details: report.details,
        }
      : report
  }

  async function handleAutocompact(arg: string): Promise<void> {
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
              ? `自动压缩：上下文 ${percent}%（窗口 ${window}，约 ${Math.floor((window * percent) / 100)} token；优先真实用量，缺失时按消息估算）`
              : `自动压缩：上下文 ${percent}%，但当前模型没有报告窗口，百分比不会生效；/autocompact <token> 或 /doctor`,
        })
      } else if (mode === 'tokens') {
        set({
          type: 'system',
          text: `自动压缩：${stored['autocompact.tokens'] ?? '100000'} token（优先真实用量，缺失时按消息估算）`,
        })
      } else {
        set({ type: 'system', text: '自动压缩：关闭' })
      }
      return
    }

    const normalized = arg.trim().toLowerCase()
    if (normalized === 'off') {
      await settings.call('set', { key: 'autocompact.mode', value: 'off' })
      set({ type: 'system', text: '自动压缩已关闭' })
      return
    }

    const percentMatch =
      /^(\d+)%$/.exec(normalized) ?? /^percent\s+(\d+)$/.exec(normalized)
    if (percentMatch !== null) {
      const percent = Number(percentMatch[1])
      if (!Number.isFinite(percent) || percent <= 0 || percent >= 100) {
        set({ type: 'system', text: '百分比要在 1 到 99 之间' })
        return
      }
      if (window <= 0) {
        set({
          type: 'system',
          text: '当前模型没有报告上下文窗口，百分比阈值不会生效；/autocompact <token>，或换一个报告窗口的模型插件',
        })
        return
      }
      await settings.call('set', { key: 'autocompact.mode', value: 'percent' })
      await settings.call('set', { key: 'autocompact.percent', value: String(percent) })
      set({ type: 'system', text: `自动压缩已设为上下文 ${percent}%` })
      return
    }

    const tokenMatch = /^(\d+)$/.exec(normalized) ?? /^tokens?\s+(\d+)$/.exec(normalized)
    if (tokenMatch !== null) {
      const tokens = Number(tokenMatch[1])
      if (!Number.isFinite(tokens) || tokens <= 0) {
        set({ type: 'system', text: 'token 数要大于 0' })
        return
      }
      await settings.call('set', { key: 'autocompact.mode', value: 'tokens' })
      await settings.call('set', { key: 'autocompact.tokens', value: String(tokens) })
      set({ type: 'system', text: `自动压缩已设为 ${tokens} token` })
      return
    }

    set({
      type: 'system',
      text: '用法：/autocompact off | 80% | 120000（也可写 percent 80 / tokens 120000）',
    })
  }


  async function doctorReport(): Promise<string[]> {
    const lines: string[] = []
    const stored = (await settings.call('all', {})) as Record<string, string>

    try {
      const plugins = await pluginStatus()
      const failed = plugins.filter((plugin) => plugin.state !== 'active')
      lines.push(
        failed.length === 0
          ? `✓ 插件：${plugins.length} 个 active`
          : `✗ 插件：${failed.map((plugin) => `${plugin.name} ${plugin.state}`).join('、')}`,
      )
    } catch (error) {
      lines.push(`✗ 插件状态读不到：${messageOf(error)}`)
    }

    const baseUrl = process.env['XATION_BASE_URL'] ?? stored['model.baseUrl'] ?? ''
    const modelName = process.env['XATION_MODEL'] ?? stored['model.model'] ?? ''
    const apiKey = process.env['XATION_API_KEY'] ?? stored['model.apiKey'] ?? ''
    if (baseUrl.length > 0 && modelName.length > 0 && apiKey.length > 0) {
      lines.push(`✓ 模型：${modelName} @ ${baseUrl}`)
    } else {
      lines.push('✗ 模型未配置完整；/provider 或 /connect')
    }
    lines.push(
      stored['model.verified'] === 'true'
        ? '✓ 模型连接已验证'
        : '· 模型连接尚未验证；/connect',
    )

    lines.push(
      isTrusted(process.cwd())
        ? '✓ 当前目录已信任'
        : '✗ 当前目录未信任；重启并确认信任',
    )

    const home = xationHome()
    const hooks = [path.join(home, 'hooks.json'), path.join(process.cwd(), '.xation', 'hooks.json')]
    lines.push(
      hooks.some((file) => fs.existsSync(file)) ? '✓ hooks 配置存在' : '· 没有 hooks 配置',
    )
    const mcp = path.join(home, 'mcp.json')
    lines.push(fs.existsSync(mcp) ? '✓ MCP 配置存在' : '· 没有 MCP 配置')

    const sessions = process.env['XATION_SESSION_DIR'] ?? path.join(home, 'sessions')
    lines.push(fs.existsSync(sessions) ? `✓ 会话目录：${sessions}` : `· 会话目录尚未创建：${sessions}`)

    const recapProvider = stored['recap.provider'] ?? 'current'
    if (recapProvider === 'endpoint') {
      const recapBase = stored['recap.baseUrl'] ?? ''
      const recapModel = stored['recap.model'] ?? ''
      lines.push(
        recapBase.length > 0 && recapModel.length > 0
          ? `✓ 回顾模型：${recapModel} @ ${recapBase}`
          : '✗ 回顾模型：endpoint 未配置完整；/settings',
      )
    } else {
      lines.push('✓ 回顾模型：当前模型')
    }

    const autoMode = stored['autocompact.mode'] ?? 'percent'
    if (autoMode === 'off') {
      lines.push('· 自动压缩：关闭')
    } else if (autoMode === 'tokens') {
      lines.push(`✓ 自动压缩：${stored['autocompact.tokens'] ?? '100000'} token`)
    } else {
      const window = await modelContextWindow()
      const percent = stored['autocompact.percent'] ?? '80'
      lines.push(
        window > 0
          ? `✓ 自动压缩：上下文 ${percent}%（窗口 ${window}）`
          : `✗ 自动压缩：百分比模式，但当前模型没有报告窗口；/autocompact <token>`,
      )
    }

    const runtime = process.execPath
    lines.push(fs.existsSync(runtime) ? `✓ 运行时：${runtime}` : `✗ 运行时不存在：${runtime}`)
    return lines
  }

  async function submit(text: string): Promise<void> {
    cancelIdleRecap()
    if (state.setup !== null && state.setup.phase === 'credentials') {
      advanceSetupField(text)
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
        set({ type: 'system', text: `当前视图：${current}。用 /tui fullscreen 或 /tui classic 切换` })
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

      set({ type: 'system', text: `未知视图：${arg}；/tui fullscreen 或 /tui classic` })
      return
    }

    if (text === '/config' || text === '/settings') {
      await openSettings()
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
        text: initProjectMemory(process.env['XATION_WORKSPACE'] ?? process.cwd()),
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
          text: `当前工作区：${process.env['XATION_WORKSPACE'] ?? process.cwd()}`,
        })
        return
      }
      const result = await switchWorkspace(target)
      set({ type: 'system', text: result.message })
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
        set({ type: 'system', text: '正在回答，等这一轮结束再开新会话' })
        return
      }
      const explicit = text.slice('/clear'.length).trim()
      if (explicit.length > 0) await doClear(explicit)
      else await openStorageChoice({ type: 'clear' })
      return
    }

    if (text === '/compact') {
      if (active !== null) {
        set({ type: 'system', text: '正在回答，等这一轮结束再压缩' })
        return
      }
      const result = (await loop.call('compact', {})) as {
        dropped: number
        messages: number
        summarized: boolean
      }
      const records = (await loop.call('history', {})) as SessionRecord[]
      set({ type: 'history', messages: historyMessages(records) })
      set({
        type: 'usage',
        inputTokens: 0,
        outputTokens: 0,
        contextWindow: 0,
        sessionTokens: 0,
      })
      set({
        type: 'system',
        text:
          result.dropped === 0
            ? '没有需要压缩的内容'
            : result.summarized
              ? `已把 ${result.dropped} 条较早消息压缩成摘要，当前 ${result.messages} 条`
              : `摘要失败，已丢弃 ${result.dropped} 条较早消息，当前 ${result.messages} 条`,
      })
      return
    }

    if (text === '/recap') {
      if (active !== null) {
        set({ type: 'system', text: '正在回答，等这一轮结束再回顾' })
        return
      }
      try {
        const recap = await generateRecapText()
        if (recap === null) {
          set({ type: 'system', text: '还没有可回顾的内容' })
          return
        }
        const info = (await loop.call('sessionInfo', {})) as {
          id?: string
          messages?: number
        }
        if ((info.id ?? '').length > 0) {
          saveRecap(xationHome(), info.id ?? '', info.messages ?? 0, recap)
        }
        set({ type: 'system', text: `回顾：${recap}` })
      } catch (error) {
        set({ type: 'system', text: `回顾失败：${messageOf(error)}` })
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
      try {
        const presets = (await setup.call('presets', {})) as Preset[]
        const preset = (Array.isArray(presets) ? presets : []).find(
          (entry) => entry.id === arg || entry.label === arg,
        )
        if (preset === undefined) {
          set({ type: 'system', text: `没有这个提供商：${arg}；/provider 查看列表` })
          return
        }
        if (preset.id === 'custom' || preset.baseUrl.length === 0) {
          await connectFlow({ baseUrl: preset.baseUrl, model: preset.model })
          return
        }
        await applyProvider(preset)
      } catch (error) {
        set({ type: 'system', text: `读取提供商失败：${messageOf(error)}` })
      }
      return
    }

    if (text === '/connect') {
      await connectFlow()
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
      await openUsage()
      return
    }

    if (text === '/model') {
      await openProviderPicker()
      return
    }

    if (text.startsWith('/model ')) {
      const name = text.slice('/model'.length).trim()
      if (name.length === 0) return
      try {
        await settings.call('set', { key: 'model.model', value: name })
        modelName = name
        set({ type: 'status', status: { model: modelName } })
        await refreshEffortLevels()
        set({ type: 'effort', effort })
        set({ type: 'system', text: `模型已设为 ${name}` })
      } catch (error) {
        set({ type: 'system', text: `切换模型失败：${messageOf(error)}` })
      }
      return
    }

    if (text === '/mode') {
      const choice = await chooseOption(`当前模式：${mode}。选择权限模式`, modes, text)
      if (choice === null) return
      try {
        await applyMode(choice)
      } catch (error) {
        set({ type: 'system', text: messageOf(error) })
      }
      return
    }

    if (text === '/effort' || text.startsWith('/effort ')) {
      const arg = text.slice('/effort'.length).trim()
      if (arg.length === 0) {
        const choice = await chooseOption(
          `当前 effort：${effort ?? 'off'}。当前模型支持：${effortLevels.join(' / ') || '无'}`,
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
        set({ type: 'system', text: `未知 effort：${arg}；/effort off|${EFFORT_LEVELS.join('|')}` })
        return
      }
      if (!effortLevels.includes(arg)) {
        set({
          type: 'system',
          text: `当前模型不支持 ${arg}。可选：off / ${effortLevels.join(' / ') || '无'}`,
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

    if (text.startsWith('/')) {
      try {
        const output = await executeCommand(text, askApproval, confirmDanger)
        if (output === null) {
          appendHistory(text)
          void runTurn(text)
          return
        }
        if (output.length > 0) set({ type: 'system', text: output })
        set({ type: 'status', status: { mode } })
      } catch (error) {
        set({ type: 'system', text: `出错了：${messageOf(error)}` })
      }
      return
    }

    if (active !== null) {
      set({ type: 'system', text: '正在回答，等这一轮结束' })
      return
    }

    appendHistory(text)
    await runTurn(text)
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
    return limit > 0 ? commandSuggestions(state.input) : []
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
      const action = REWIND_ACTIONS[hit.index]
      if (action !== undefined) void executeRewind(action.mode)
      return
    }

    if (hit.area === 'modal' && providerOpen) {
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
    if (setup.phase === 'failed') {
      setupPresetIndex = hit.index
      if (hit.index === 0) void startSetupTest()
      else backSetup()
    }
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
    if (askPreviousMode === 'inline' && state.mode === 'fullscreen') {
      set({ type: 'mode', mode: 'inline' })
    }
    askPreviousMode = 'fullscreen'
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
    if (data !== null) void loop.call('answer', { id: data.id, value })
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
    if (data !== null) void loop.call('answer', { id: data.id, value: '（已取消）' })
  }

  function openAsk(ask: {
    readonly id: string
    readonly question: string
    readonly options: readonly string[]
    readonly allowInput: boolean
    readonly secret?: boolean
    readonly initial?: string
    readonly keepInput?: boolean
  }): void {
    askPreviousMode = state.mode === 'inline' ? 'inline' : 'fullscreen'
    askData = {
      id: ask.id,
      question: ask.question,
      options: ask.options,
      allowInput: ask.allowInput,
      secret: ask.secret === true,
      keepInput: ask.keepInput === true,
    }
    const initial = ask.initial ?? ''
    askEditor = createInlineInput(initial, initial.length, ask.secret === true)
    askIndex = 0
    syncAsk()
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

  function handleAskKey(key: Key): void {
    if (askData === null) return

    if (key.type === 'ctrl-c') {
      const agentAsk = localAskResolve === null
      cancelAsk()
      if (agentAsk) active?.abort()
      return
    }

    const total = askData.options.length + (askData.allowInput ? 1 : 0)
    if (key.type === 'up' || key.type === 'down') {
      askIndex = moveSelect(askIndex, key.type === 'up' ? -1 : 1, total)
      syncAsk()
      return
    }

    if (key.type === 'escape') {
      cancelAsk()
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
      `再按 ${remaining} 次 Enter 确认 ${dangerApproval.action} · Esc 取消`,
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

  function hoverCard(id: string): void {
    const index = state.messages.findIndex((message) => message.id === id)
    if (index >= 0 && state.focusCard !== index) set({ type: 'focus.card', index })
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
      if (hit.index < REWIND_ACTIONS.length && rewindActionIndex !== hit.index) {
        rewindActionIndex = hit.index
        rewindActionModal()
      }
      return
    }
    if (providerOpen) {
      if (hit.index < providerPresets.length && providerIndex !== hit.index) {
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

  function handleKey(key: Key): void {
    if (key.type === 'ctrl-d') shutdown()

    if (key.type === 'move') {
      if (inputFocused()) {
        renderer.clearHover()
        return
      }
      const listHit = renderer.hitList(key.x, key.y)
      const card = renderer.hitCard(key.x, key.y)
      if (listHit !== null) hoverList(listHit)
      else if (card !== null) hoverCard(card)
      renderer.hover(key.x, key.y)
      return
    }
    if (key.type !== 'mouse') renderer.clearHover()

    if (dangerApproval !== null) {
      if (key.type === 'escape') {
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
        const hit = renderer.hitList(key.x, key.y)
        if (hit !== null && hit.area === 'ask') handleAskHit(hit.index)
        return
      }
      handleAskKey(key)
      return
    }

    if (key.type === 'mouse') {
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
      if (usageOpen && usageView === 'month') {
        const cell = renderer.hitCell(key.x, key.y)
        if (cell !== null && usageCells[cell] !== undefined) {
          void openUsageDay(usageCells[cell].date)
          return
        }
      }
      const listHit = renderer.hitList(key.x, key.y)
      if (listHit !== null) {
        handleListClick(listHit)
        return
      }
      if (state.modal !== null || state.setup !== null || state.transcript) return
      const link = renderer.hitLink(key.x, key.y)
      if (link !== null) {
        openExternal(link)
        return
      }
      const card = renderer.hitCard(key.x, key.y)
      if (card !== null) {
        set({ type: 'card.toggle', id: card })
        return
      }
      const target = renderer.hit(key.x, key.y)
      if (target === 'bottom') {
        set({ type: 'scroll', scroll: 0 })
        return
      }
      if (target === 'mode') void cycleMode()
      if (target === 'model') void openSettings()
      if (target === 'effort') void cycleEffort()
      return
    }

    if (usageOpen) {
      handleUsageKey(key)
      return
    }

    if (statusOpen) {
      handleStatusKey(key)
      return
    }

    if (pluginsOpen) {
      handlePluginsKey(key)
      return
    }

    if (mcpOpen) {
      handleMcpKey(key)
      return
    }

    if (contextOpen) {
      handleContextKey(key)
      return
    }

    if (storageOpen) {
      handleStorageKey(key)
      return
    }

    if (rewindOpen) {
      handleRewindKey(key)
      return
    }

    if (rewindActionOpen) {
      handleRewindActionKey(key)
      return
    }

    if (key.type === 'wheel') {
      if (state.transcript) {
        const step = 3
        const next =
          key.direction === 'up' ? state.transcriptScroll + step : Math.max(0, state.transcriptScroll - step)
        set({ type: 'transcript.scroll', scroll: next })
        return
      }
      if (state.mode === 'fullscreen' && state.modal === null && state.setup === null) {
        const step = 3
        set({
          type: 'scroll',
          scroll: key.direction === 'up' ? state.scroll + step : Math.max(0, state.scroll - step),
        })
      }
      return
    }

    if (state.transcript) {
      if ((key.type === 'ctrl' && key.key === 'o') || key.type === 'escape') {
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

    if (
      key.type === 'ctrl' &&
      (key.key === 'j' || key.key === 'k') &&
      state.setup === null &&
      !settingsOpen
    ) {
      const cards = state.messages
        .map((message, index) => ({ message, index }))
        .filter((entry) => entry.message.role === 'tool' || entry.message.role === 'thinking')
      if (cards.length > 0) {
        const current = cards.findIndex((entry) => entry.index === state.focusCard)
        const step = key.key === 'j' ? 1 : -1
        const next = (current + step + cards.length) % cards.length
        set({ type: 'focus.card', index: cards[next]?.index ?? -1 })
      }
      return
    }

    if (key.type === 'escape' && state.focusCard >= 0) {
      set({ type: 'focus.card', index: -1 })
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

    if (
      key.type === 'ctrl' &&
      key.key === 'o' &&
      state.setup === null &&
      !settingsOpen &&
      !modalClose &&
      approval === null
    ) {
      set({ type: 'transcript', open: true })
      return
    }

    if (state.setup !== null) {
      if (state.setup.phase === 'trust') {
        if (key.type === 'escape') {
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

      if (key.type === 'escape') {
        backSetup()
        return
      }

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

      if (state.setup.phase === 'failed') {
        if (key.type === 'up' || key.type === 'down') {
          setupPresetIndex = moveSelect(
            setupPresetIndex,
            key.type === 'up' ? -1 : 1,
            2,
          )
          publishSetup()
        }
        if (key.type === 'enter') {
          if (setupPresetIndex === 0) void startSetupTest()
          else backSetup()
        }
        return
      }

      if (state.setup.phase === 'testing') return
      if (key.type === 'shift-tab') return
      if (
        state.setup.phase === 'credentials' &&
        key.type === 'enter' &&
        editor.text.trim().length === 0
      ) {
        const field = setupFieldsMeta[setupFieldIndex]
        setupMessage = `${field?.label ?? '这一项'} 不能为空`
        publishSetup()
        return
      }
    }

    if (providerOpen) {
      handleProviderKey(key)
      return
    }

    if (sessionsOpen) {
      handleSessionsKey(key)
      return
    }

    if (settingsOpen) {
      handleSettingsKey(key)
      return
    }

    if (key.type === 'shift-tab') {
      void cycleMode()
      return
    }

    if (key.type === 'ctrl') {
      if (key.key === 'i') {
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
      if (key.key === 'e') {
        set({ type: 'expand.tools', expanded: !state.expandTools })
        return
      }
      const command = tuiConfig.bindings[`ctrl-${key.key}`]
      if (command !== undefined && !modalClose && approval === null) void submit(command)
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

    if (key.type === 'ctrl-l') {
      renderer.redraw()
      return
    }

    if (key.type === 'ctrl-c') {
      if (active !== null) {
        active.abort()
        return
      }
      if (editor.text.length > 0) {
        editor = createEditor(editor.history)
        set({ type: 'input', text: '' })
        return
      }
      shutdown()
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
  process.stdout.on('resize', () => renderer.render(state))
  process.stdin.setRawMode(true)
  process.stdin.resume()
  process.stdin.on('data', (chunk: Buffer) => {
    for (const key of parseKeys(chunk)) handleKey(key)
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
      if ((await setup.call('needsSetup', {})) === true) await beginSetup()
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
  }

  renderer.render(state)

  if (isTrusted(process.cwd())) {
    void continueStartup()
  } else {
    showTrust()
  }
}

async function runPipe(): Promise<void> {
  const lines = readline.createInterface({ input: process.stdin, terminal: false })
  const iterator = lines[Symbol.asyncIterator]()
  const noApproval: Ask = async () => false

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

    if (text.startsWith('/')) {
      try {
        const output = await executeCommand(text, noApproval)
        if (output !== null) {
          process.stdout.write(`${output}\n`)
          continue
        }
      } catch (error) {
        process.stderr.write(`${messageOf(error)}\n`)
        continue
      }
    }

    try {
      const view = createTurnView((chunk) => process.stdout.write(chunk))
      view.begin()
      for await (const event of loop.stream('turn', { text })) {
        const chunk = event as { type?: string; text?: string; name?: string; output?: string }
        if (chunk.type === 'text') view.event({ type: 'text', text: chunk.text ?? '' })
        if (chunk.type === 'tool') {
          view.event({ type: 'tool', name: chunk.name ?? '', output: chunk.output ?? '' })
        }
      }
      view.end()
    } catch (error) {
      const message = messageOf(error)

      if (needsConfig(message)) {
        const fields = await setupFields()
        const answers: Record<string, string> = {}

        for (const field of fields) {
          process.stdout.write(`${field.label}：`)
          const answer = await nextText()
          if (answer === null) {
            process.stderr.write('配置没填完；重新运行并按提示依次输入\n')
            runtime.close()
            process.exit(1)
          }
          answers[field.key] = answer
        }

        await setup.call('submit', answers)
        try {
          await testConnection(model)
          await settings.call('set', { key: 'model.verified', value: 'true' })
          process.stdout.write('连接成功\n')
        } catch (error) {
          process.stderr.write(`连接失败：${messageOf(error)}\n`)
          continue
        }
        await turn(
          text,
          null,
          (chunk) => process.stdout.write(chunk),
          () => {},
          () => {},
          () => {},
          (ask) => {
            void loop.call('answer', { id: ask.id, value: '（管道模式无法交互提问）' })
          },
          null,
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
