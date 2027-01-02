import path from 'node:path'

import { xationHome } from '../../../sdk/src/index.ts'
import type { EffortLevel } from '../contracts/chat-model/types.ts'
import type { ModeSetResult } from '../contracts/mode/types.ts'
import type { SessionWorked } from '../contracts/session/types.ts'
import {
  applyEvent,
  CLAUDE_COLORS,
  colorEnabled,
  createEditor,
  createInlineInput,
  createRenderer,
  createTheme,
  DEFAULT_THEME_LAYOUT,
  estimateTokens,
  formatDuration,
  formatTokens,
  initialState,
  readMode,
} from '../../../tui/src/index.ts'
import type {
  InlineInput,
  Key,
  LayoutTheme,
  Renderer,
  ScrollbarTarget,
  ThemeColors,
  TitleBarState,
  ViewCompaction,
  ViewEvent,
  ViewState,
} from '../../../tui/src/index.ts'
import { AttachmentSession } from '../attachments.ts'
import type { LoadedImage } from '../attachments.ts'
import { DEFAULT_TUI_CONFIG, fillTemplate, loadResolvedTheme, loadTuiConfig, saveTuiConfig } from '../config.ts'
import type { TuiConfig } from '../config.ts'
import { buildContextReport } from '../context-report.ts'
import type { ContextReport } from '../context-report.ts'
import { terminalCopy } from '../copy.ts'
import type { TerminalCopy } from '../copy.ts'
import { effortHasSplash, isEffortLevel } from '../effort-levels.ts'
import { loadHistory } from '../history.ts'
import { isCancelKey } from '../keybindings.ts'
import { messageOf } from '../message.ts'
import { DEFAULT_MODEL_PROTOCOL } from '../model-view.ts'
import type { ModelProfile, ModelProtocol, Provider, ProviderGroup } from '../model-view.ts'
import type { PanelFocus } from '../panel-focus.ts'
import { pluginLines, refreshEffortLevels } from '../shared.ts'
import type { Preset, SessionRecord, SessionSummary, SetupField, SharedState } from '../shared.ts'
import { installTerminalGuard } from '../terminal-guard.ts'
import { createTitleController } from '../title-controller.ts'
import { startUiContributions } from '../ui-contributions.ts'
import { createUsagePanel } from '../usage-panel.ts'
import { createWheelScroll } from '../wheel.ts'

export type ProviderChoice =
  | { readonly kind: 'group'; readonly group: ProviderGroup }
  | { readonly kind: 'preset'; readonly preset: Preset }
  | { readonly kind: 'connect' }

export type ModelPickerChoice =
  | { readonly kind: 'scope'; readonly group: ProviderGroup }
  | { readonly kind: 'refresh'; readonly group: ProviderGroup }
  | { readonly kind: 'profile'; readonly profile: ModelProfile }
  | { readonly kind: 'new'; readonly template: ModelProfile; readonly model: string }
  | { readonly kind: 'providers' }
  | { readonly kind: 'connect' }

export type PendingActionMenu =
  | { readonly kind: 'provider'; readonly group: ProviderGroup; readonly index: number }
  | { readonly kind: 'model'; readonly profile: ModelProfile; readonly index: number }

export type RewindMode = 'both' | 'conversation' | 'files' | 'summary'

export type StorageAction =
  | { readonly type: 'clear' }
  | { readonly type: 'convert'; readonly sessionId: string }

export const REWIND_MODES: readonly RewindMode[] = ['both', 'conversation', 'files', 'summary']

export interface SettingItem {
  readonly key: string
  readonly label: string
  readonly kind: 'boolean' | 'choice' | 'text' | 'secret'
  readonly values?: readonly string[]
  readonly defaultValue?: string
}

export interface AskData {
  readonly id: string
  readonly question: string
  readonly options: readonly string[]
  readonly values?: readonly string[]
  readonly allowInput: boolean
  readonly secret: boolean
  readonly keepInput: boolean
}

export interface DangerApproval {
  readonly title: string
  readonly lines: readonly string[]
  readonly action: string
  readonly resolve: (approved: boolean) => void
  presses: number
}

export interface InteractiveHooks {
  cancelIdleRecap: () => void
  scheduleIdleRecap: () => void
  chooseOption: (question: string, options: readonly string[], command?: string) => Promise<string | null>
  openModels: (scope?: ProviderGroup | null, initialFilter?: string) => void
  runTurn: (text: string, displayText?: string, images?: readonly LoadedImage[]) => Promise<void>
  beginSetup: (retryAfter?: string | null) => Promise<void>
  closeAsk: () => void
  continueStartup: () => Promise<void>
}

export interface InteractiveContext {
  readonly shared: SharedState
  readonly hooks: InteractiveHooks
  readonly terminal: { write: (text: string) => void; readonly columns: number; readonly rows: number }
  readonly renderer: Renderer
  readonly wheel: ReturnType<typeof createWheelScroll>
  readonly attachments: AttachmentSession
  readonly usage: ReturnType<typeof createUsagePanel>
  readonly uiHub: ReturnType<typeof startUiContributions> | null
  readonly restoreTerminal: () => void
  readonly copy: () => TerminalCopy
  readonly cancels: (key: Key, force?: boolean) => boolean
  readonly colors: () => ThemeColors
  readonly set: (event: ViewEvent) => void
  readonly scrollTo: (scroll: number) => void
  readonly setError: (text: string) => void
  readonly setTitleOutcome: (outcome: 'idle' | 'done' | 'error') => void
  readonly showCompaction: (compaction: ViewCompaction | null) => void
  readonly applyTuiConfig: (patch: Partial<TuiConfig>) => void
  readonly previewLanguage: (language: 'en' | 'zh-CN') => void
  readonly themeLayout: () => LayoutTheme
  readonly reloadTuiConfig: () => void
  readonly refreshPlugins: () => Promise<void>
  readonly shutdown: () => never
  readonly formatWorked: (worked: SessionWorked) => string
  readonly syncModelStatusUi: (message: string) => Promise<void>
  readonly applyMode: (next: string) => Promise<void>
  readonly cycleMode: () => Promise<void>
  readonly saveEffort: (value: EffortLevel | null, announce?: boolean) => Promise<void>
  readonly selectStatusValue: (target: 'mode' | 'effort') => Promise<void>
  readonly modelContextWindow: () => Promise<number>
  readonly contextReport: (windowArg?: number) => Promise<ContextReport>

  tuiConfig: TuiConfig
  state: ViewState
  editor: ReturnType<typeof createEditor>
  active: AbortController | null
  retryImages: LoadedImage[]
  approval: ((approved: boolean) => void) | null
  modalClose: boolean

  settingsOpen: boolean
  settingsIndex: number
  settingsFocus: PanelFocus
  settingsFocusBeforeSearch: 'tabs' | 'content'
  settingsSearch: string
  settingsValues: Record<string, string>
  settingsSchema: SettingItem[]
  settingsEdit: { readonly key: string; readonly input: InlineInput } | null
  settingsTab: number

  statusOpen: boolean
  statusIndex: number
  infoFocus: PanelFocus
  infoFocusBeforeSearch: 'tabs' | 'content'
  infoSearch: string
  panelScrollBefore: number
  statusTexts: string[]
  pluginsOpen: boolean
  pluginsIndex: number
  pluginsTexts: string[]
  mcpOpen: boolean
  mcpIndex: number
  mcpTexts: string[]
  contextOpen: boolean
  contextIndex: number
  contextTexts: string[]

  sessionsOpen: boolean
  sessionIndex: number
  sessionChoices: SessionSummary[]
  sessionVisible: SessionSummary[]
  sessionSearch: string
  sessionSearchActive: boolean

  providerOpen: boolean
  providerIndex: number
  choosingModel: boolean
  modelFilter: string
  modelChoices: ModelProfile[]
  modelScope: ProviderGroup | null
  modelPickerTab: 0 | 1
  providerChoices: ProviderChoice[]
  actionMenu: PendingActionMenu | null
  actionMenuIndex: number
  confirmingModelDelete: ModelProfile | null
  providerMessage: string
  deletingSelection: boolean
  pickerScroll: number

  rewindOpen: boolean
  rewindIndex: number
  rewindChoices: Array<{ readonly index: number; readonly record: SessionRecord }>
  rewindTarget: { readonly index: number; readonly record: SessionRecord } | null
  rewindActionOpen: boolean
  rewindActionIndex: number

  storageOpen: boolean
  storageIndex: number
  storageChoices: string[]
  storageAction: StorageAction | null

  askData: AskData | null
  askEditor: InlineInput
  askIndex: number
  localAskResolve: ((value: string | null) => void) | null
  recapTimer: ReturnType<typeof setTimeout> | null
  dangerApproval: DangerApproval | null

  retryText: string | null
  setupPresets: Preset[]
  setupProtocol: ModelProtocol
  originalEndpoint: string
  editingProvider: ProviderGroup | null
  setupFieldsMeta: SetupField[]
  setupValues: Record<string, string>
  setupPresetIndex: number
  setupFieldIndex: number
  setupPhase: 'provider' | 'credentials' | 'testing' | 'review'
  discovery: AbortController | null
  pendingProvider: Provider | null
  savingProvider: boolean
  fromPresets: boolean
  catalogMessage: string
  modelSwitch: Promise<boolean> | null
  setupMessage: string | null
  trustIndex: number
  languageIndex: number
  prefIndex: number
  prefDraft: {
    updateCheck: boolean
    sessionStorage: 'jsonl' | 'tree'
    jobsOnClose: 'stop' | 'keep'
  }
  scrollbarDrag: { readonly target: ScrollbarTarget; readonly grabOffset: number } | null
  pendingKeyInput: string
  keyFlushTimer: ReturnType<typeof setTimeout> | null
  compactionTimer: ReturnType<typeof setTimeout> | null
}

export function createInteractiveContext(shared: SharedState): InteractiveContext {
  const loaded = loadTuiConfig()
  const warning = loaded.warning
  let customColors: Partial<ThemeColors> | null = null
  let themeLayout: LayoutTheme | null = null
  let themeWarning: string | null = null

  const bundled = loadResolvedTheme(DEFAULT_TUI_CONFIG.theme, '', loaded.config.language)
  const baseColors: ThemeColors = {
    ...CLAUDE_COLORS,
    ...(bundled.colors ?? {}),
  }

  const hooks: InteractiveHooks = {
    cancelIdleRecap: () => {},
    scheduleIdleRecap: () => {},
    chooseOption: async () => null,
    openModels: () => {},
    runTurn: async () => {},
    beginSetup: async () => {},
    closeAsk: () => {},
    continueStartup: async () => {},
  }

  const colors = (): ThemeColors => ({
    ...baseColors,
    ...(customColors ?? {}),
  })

  const refreshTheme = (cfg: TuiConfig): void => {
    const theme = loadResolvedTheme(cfg.theme, cfg.themeFile, cfg.language)
    customColors = theme.colors
    themeLayout = theme.layout
    themeWarning = theme.warning
  }

  refreshTheme(loaded.config)

  let initial = applyEvent(initialState(readMode()), {
    type: 'status',
    status: { mode: shared.mode, model: shared.modelName },
  })
  initial = applyEvent(initial, { type: 'cwd', text: process.cwd() })
  initial = applyEvent(initial, { type: 'plugins', plugins: shared.startPlugins })
  initial = applyEvent(initial, { type: 'effort', effort: shared.effort })
  const startupWarning = [warning, themeWarning]
    .filter((value) => value !== null)
    .join(terminalCopy(loaded.config.language).common.clause)
  if (startupWarning.length > 0) {
    initial = applyEvent(initial, { type: 'block.append', kind: 'system', text: startupWarning })
  }
  if (shared.planModeActive) shared.workflow.begin()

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
      spacing: loaded.config.spacing === 'comfortable' ? 1 : 0,
      banner: loaded.config.banner === 'on',
      prompt: loaded.config.prompt,
      workingFormat: loaded.config.workingFormat,
      suggestionWidth: loaded.config.suggestionWidth,
      suggestionLimit: loaded.config.suggestionLimit,
      panelHeight: loaded.config.panelHeight,
      scrollbar: loaded.config.scrollbar,
      mouse: true,
      language: loaded.config.language,
      statusLine: loaded.config.statusLine,
    },
  })

  const titleController = createTitleController(
    (text) => terminal.write(text),
    Boolean(process.stdout.isTTY),
    () => (themeLayout ?? DEFAULT_THEME_LAYOUT).style,
  )
  let titleOutcome: 'idle' | 'done' | 'error' = 'idle'
  const syncTitle = (): void => {
    const waiting = ctx.askData !== null || ctx.approval !== null || ctx.dangerApproval !== null
    const state: TitleBarState = waiting ? 'waiting' : ctx.state.busy ? 'working' : titleOutcome
    titleController.update({
      state,
      cwd: ctx.state.cwd,
      model: ctx.state.status.model,
    })
  }

  let terminalRestored = false
  const restoreTerminal = (): void => {
    if (terminalRestored) return
    terminalRestored = true
    titleController.dispose()
    if (process.stdin.isTTY) process.stdin.setRawMode(false)
    renderer.close()
  }

  const ctx: InteractiveContext = {
    shared,
    hooks,
    terminal,
    renderer,
    wheel: createWheelScroll((scroll) => {
      if (ctx.state.transcript) ctx.set({ type: 'transcript.scroll', scroll })
      else if (ctx.state.mode === 'fullscreen' && !ctx.state.modal && !ctx.state.setup && !ctx.state.ask) {
        ctx.set({ type: 'scroll', scroll })
      }
    }),
    attachments: new AttachmentSession(),
    usage: createUsagePanel(
      shared.clients.usageCalendar ?? null,
      (event) => ctx.set(event),
      () => createTheme(colorEnabled(), colors()),
      () => ctx.tuiConfig.panelHeight,
      () => ctx.tuiConfig.language,
    ),
    uiHub: shared.clients.ui
      ? startUiContributions(shared.clients.ui, renderer, (message) => {
          process.stderr.write(`UI contributions unavailable: ${message}\n`)
        })
      : null,
    restoreTerminal,
    copy: () => terminalCopy(ctx.tuiConfig.language),
    cancels: (key, force = false) => force || isCancelKey(ctx.tuiConfig.bindings, key),
    colors,
    set: (event) => {
      if (
        event.type === 'history' ||
        event.type === 'mode' ||
        event.type === 'transcript' ||
        event.type === 'modal' ||
        event.type === 'setup' ||
        event.type === 'ask'
      ) {
        ctx.wheel.close()
      }
      if (
        ctx.state.mode === 'fullscreen' &&
        ctx.state.scroll > 0 &&
        (event.type === 'block.delta' && event.kind === 'assistant' ||
          (event.type === 'block.append' && (event.kind === 'user' || event.kind === 'tool')))
      ) {
        ctx.state = applyEvent(ctx.state, { type: 'unread', unread: ctx.state.unread + 1 })
      }
      if (event.type === 'scroll' && event.scroll === 0) {
        ctx.state = applyEvent(ctx.state, { type: 'unread', unread: 0 })
      }
      ctx.state = applyEvent(ctx.state, event)
      renderer.render(ctx.state)
      syncTitle()
    },
    scrollTo: (scroll) => {
      const modal = ctx.state.modal
      if (modal !== null && modal.ensureVisible !== undefined) {
        const { ensureVisible, ...rest } = modal
        if (ensureVisible !== undefined) {
          ctx.state = applyEvent(ctx.state, { type: 'modal', modal: rest })
        }
      }
      ctx.set({ type: 'scroll', scroll })
    },
    setError: (text) => {
      ctx.set({ type: 'block.append', kind: 'system', text, tone: 'error' })
    },
    setTitleOutcome: (outcome) => {
      titleOutcome = outcome
      syncTitle()
    },
    showCompaction: (compaction) => {
      if (ctx.compactionTimer !== null) clearTimeout(ctx.compactionTimer)
      ctx.compactionTimer = null
      ctx.set({ type: 'compaction', compaction })
      if (compaction === null || compaction.phase === 'running') return
      ctx.compactionTimer = setTimeout(
        () => ctx.showCompaction(null),
        compaction.phase === 'failed' ? 5000 : 1600,
      )
    },
    applyTuiConfig: (patch) => {
      ctx.tuiConfig = saveTuiConfig(patch)
      refreshTheme(ctx.tuiConfig)
      renderer.update({
        colors: colors(),
        themeLayout: themeLayout ?? DEFAULT_THEME_LAYOUT,
        layout: {
          spacing: ctx.tuiConfig.spacing === 'comfortable' ? 1 : 0,
          banner: ctx.tuiConfig.banner === 'on',
          prompt: ctx.tuiConfig.prompt,
          workingFormat: ctx.tuiConfig.workingFormat,
          suggestionWidth: ctx.tuiConfig.suggestionWidth,
          suggestionLimit: ctx.tuiConfig.suggestionLimit,
          panelHeight: ctx.tuiConfig.panelHeight,
          scrollbar: ctx.tuiConfig.scrollbar,
          mouse: true,
          language: ctx.tuiConfig.language,
          statusLine: ctx.tuiConfig.statusLine,
        },
      })
      titleController.refresh()
    },
    previewLanguage: (language) => {
      renderer.update({
        colors: colors(),
        themeLayout: themeLayout ?? DEFAULT_THEME_LAYOUT,
        layout: {
          spacing: ctx.tuiConfig.spacing === 'comfortable' ? 1 : 0,
          banner: ctx.tuiConfig.banner === 'on',
          prompt: ctx.tuiConfig.prompt,
          workingFormat: ctx.tuiConfig.workingFormat,
          suggestionWidth: ctx.tuiConfig.suggestionWidth,
          suggestionLimit: ctx.tuiConfig.suggestionLimit,
          panelHeight: ctx.tuiConfig.panelHeight,
          scrollbar: ctx.tuiConfig.scrollbar,
          mouse: true,
          language,
          statusLine: ctx.tuiConfig.statusLine,
        },
      })
    },
    themeLayout: () => themeLayout ?? DEFAULT_THEME_LAYOUT,
    reloadTuiConfig: () => {
      const next = loadTuiConfig()
      ctx.tuiConfig = next.config
      refreshTheme(ctx.tuiConfig)
      renderer.update({
        colors: colors(),
        themeLayout: themeLayout ?? DEFAULT_THEME_LAYOUT,
        layout: {
          spacing: ctx.tuiConfig.spacing === 'comfortable' ? 1 : 0,
          banner: ctx.tuiConfig.banner === 'on',
          prompt: ctx.tuiConfig.prompt,
          workingFormat: ctx.tuiConfig.workingFormat,
          suggestionWidth: ctx.tuiConfig.suggestionWidth,
          suggestionLimit: ctx.tuiConfig.suggestionLimit,
          panelHeight: ctx.tuiConfig.panelHeight,
          scrollbar: ctx.tuiConfig.scrollbar,
          mouse: true,
          language: ctx.tuiConfig.language,
          statusLine: ctx.tuiConfig.statusLine,
        },
      })
    },
    refreshPlugins: async () => {
      try {
        ctx.set({ type: 'plugins', plugins: await pluginLines(shared.clients) })
      } catch {
        // 状态刷新失败不影响对话
      }
    },
    shutdown: () => {
      clearInterval(animationTimer)
      ctx.wheel.close()
      ctx.hooks.cancelIdleRecap()
      if (ctx.keyFlushTimer !== null) clearTimeout(ctx.keyFlushTimer)
      if (ctx.compactionTimer !== null) clearTimeout(ctx.compactionTimer)
      restoreTerminal()
      shared.clients.close()
      process.exit(0)
    },
    formatWorked: (worked) =>
      fillTemplate(ctx.tuiConfig.workedFormat, {
        duration:
          worked.durationMs < 1000 ? `${worked.durationMs}ms` : formatDuration(worked.durationMs),
        tokens: formatTokens(worked.tokens),
      }),
    syncModelStatusUi: async (message) => {
      ctx.set({ type: 'status', status: { model: shared.modelName } })
      await refreshEffortLevels(shared)
      ctx.set({ type: 'effort', effort: shared.effort })
      renderer.notify(message, 'status')
      const retry = ctx.retryText
      if (retry !== null) {
        ctx.retryText = null
        const images = ctx.retryImages
        ctx.retryImages = []
        await ctx.hooks.runTurn(retry, retry, images)
      }
    },
    applyMode: async (next) => {
      const wasWorkflow = shared.planModeActive
      if (shared.clients.mode === undefined) {
        const result = (await shared.clients.policy.call('setMode', { mode: next })) as {
          mode?: string
        } | null
        shared.mode = typeof result?.mode === 'string' ? result.mode : next
        shared.planModeActive = Boolean(await shared.clients.policy.call('isPlanMode', {}))
      } else {
        const switched = (await shared.clients.mode.call('set', { name: next })) as ModeSetResult
        shared.mode = switched.mode.name
        shared.planModeActive = switched.mode.isPlan
      }
      if (shared.planModeActive && !wasWorkflow) shared.workflow.begin()
      if (!shared.planModeActive) shared.workflow.stop()
      ctx.set({ type: 'status', status: { mode: shared.mode } })
    },
    cycleMode: async () => {
      const index = shared.modes.indexOf(shared.mode)
      const next = shared.modes[(index + 1) % shared.modes.length] ?? shared.mode
      try {
        await ctx.applyMode(next)
      } catch (error) {
        ctx.set({ type: 'block.append', kind: 'system', text: messageOf(error) })
      }
    },
    saveEffort: async (value, announce = true) => {
      try {
        await shared.clients.settings.call('set', { key: 'model.effort', value: value ?? '' })
        shared.effort = value
        ctx.set({ type: 'effort', effort: shared.effort })
        if (announce) {
          renderer.notify(
            value === null ? ctx.copy().view.effortOff : ctx.copy().view.effortSet(value),
            'status',
          )
        }
      } catch (error) {
        ctx.setError(ctx.copy().autocompact.saveFailed(messageOf(error)))
      }
    },
    selectStatusValue: async (target) => {
      const permission = target === 'mode'
      const current = permission ? shared.mode : shared.effort ?? 'off'
      const values = permission ? shared.modes : ['off', ...shared.effortLevels]
      const label = permission ? ctx.copy().picker.permissions : ctx.copy().picker.reasoning
      const options = [current, ...values.filter((value) => value !== current)]
      try {
        const choice = await ctx.hooks.chooseOption(`${label} · ${current}`, options, '')
        if (choice === null || choice === current || !values.includes(choice)) return
        if (permission) await ctx.applyMode(choice)
        else if (choice === 'off' || isEffortLevel(choice)) {
          await ctx.saveEffort(choice === 'off' ? null : choice, false)
        }
      } catch (error) {
        ctx.setError(
          `${label}${ctx.copy().common.labelSeparator}${messageOf(error)} · /${target}`,
        )
      }
    },
    modelContextWindow: async () => {
      try {
        const info = (await shared.clients.model.call('describe', {})) as {
          contextWindow?: unknown
        } | null
        return info !== null && typeof info.contextWindow === 'number' && info.contextWindow > 0
          ? Math.floor(info.contextWindow)
          : 0
      } catch {
        // 旧模型插件没有 describe；窗口未知时百分比模式会被明确拒绝
        return 0
      }
    },
    contextReport: async (windowArg) => {
      const window = windowArg ?? (await ctx.modelContextWindow())
      const counts: Record<string, number> = {
        user: 0,
        assistant: 0,
        thinking: 0,
        tool: 0,
        system: 0,
      }
      for (const message of ctx.state.messages) {
        counts[message.kind] = (counts[message.kind] ?? 0) + estimateTokens(message.text)
      }
      let stored: Record<string, string> = {}
      let settingsWarning = false
      try {
        stored = (await shared.clients.settings.call('all', {})) as Record<string, string>
      } catch {
        settingsWarning = true
      }
      const rawPercent = Number(stored['autocompact.percent'] ?? '80')
      const rawTokens = Number(stored['autocompact.tokens'] ?? '100000')
      const autoMode = stored['autocompact.mode']
      const report = buildContextReport(
        {
          pct: ctx.state.contextPct,
          window,
          sessionInput: shared.sessionInput,
          sessionOutput: shared.sessionOutput,
          estimates: counts,
          autocompact: {
            mode: autoMode === 'tokens' ? 'tokens' : autoMode === 'off' ? 'off' : 'percent',
            percent: Number.isFinite(rawPercent) ? rawPercent : 80,
            tokens: Number.isFinite(rawTokens) ? rawTokens : 100000,
          },
        },
        ctx.tuiConfig.language,
      )
      return settingsWarning
        ? {
            occupancy: [...report.occupancy, ctx.copy().autocompact.settingsReadFailed],
            details: report.details,
          }
        : report
    },

    tuiConfig: loaded.config,
    state: initial,
    editor: createEditor(loadHistory()),
    active: null,
    retryImages: [],
    approval: null,
    modalClose: false,

    settingsOpen: false,
    settingsIndex: 0,
    settingsFocus: 'tabs',
    settingsFocusBeforeSearch: 'tabs',
    settingsSearch: '',
    settingsValues: { ...(shared.initialSettings ?? {}) },
    settingsSchema: [],
    settingsEdit: null,
    settingsTab: 0,

    statusOpen: false,
    statusIndex: 0,
    infoFocus: 'tabs',
    infoFocusBeforeSearch: 'tabs',
    infoSearch: '',
    panelScrollBefore: 0,
    statusTexts: [],
    pluginsOpen: false,
    pluginsIndex: 0,
    pluginsTexts: [],
    mcpOpen: false,
    mcpIndex: 0,
    mcpTexts: [],
    contextOpen: false,
    contextIndex: 0,
    contextTexts: [],

    sessionsOpen: false,
    sessionIndex: 0,
    sessionChoices: [],
    sessionVisible: [],
    sessionSearch: '',
    sessionSearchActive: false,

    providerOpen: false,
    providerIndex: 0,
    choosingModel: false,
    modelFilter: '',
    modelPickerTab: 0,
    modelChoices: [],
    modelScope: null,
    providerChoices: [],
    actionMenu: null,
    actionMenuIndex: 0,
    confirmingModelDelete: null,
    providerMessage: '',
    deletingSelection: false,
    pickerScroll: 0,

    rewindOpen: false,
    rewindIndex: 0,
    rewindChoices: [],
    rewindTarget: null,
    rewindActionOpen: false,
    rewindActionIndex: 0,

    storageOpen: false,
    storageIndex: 0,
    storageChoices: [],
    storageAction: null,

    askData: null,
    askEditor: createInlineInput(),
    askIndex: 0,
    localAskResolve: null,
    recapTimer: null,
    dangerApproval: null,

    retryText: null,
    setupPresets: [],
    setupProtocol: DEFAULT_MODEL_PROTOCOL,
    originalEndpoint: '',
    editingProvider: null,
    setupFieldsMeta: [],
    setupValues: {},
    setupPresetIndex: 0,
    setupFieldIndex: 0,
    setupPhase: 'provider',
    discovery: null,
    pendingProvider: null,
    savingProvider: false,
    fromPresets: false,
    catalogMessage: '',
    modelSwitch: null,
    setupMessage: null,
    trustIndex: 0,
    languageIndex: loaded.config.language === 'zh-CN' ? 1 : 0,
    prefIndex: 0,
    prefDraft: { updateCheck: true, sessionStorage: 'jsonl', jobsOnClose: 'stop' },
    scrollbarDrag: null,
    pendingKeyInput: '',
    keyFlushTimer: null,
    compactionTimer: null,
  }

  let animationFrame = 0
  const animationTimer = setInterval(() => {
    if (ctx.state.setup !== null) return
    const compacting = ctx.state.compaction?.phase === 'running'
    const contextDanger =
      ctx.state.contextPct !== null && ctx.state.contextPct >= ctx.state.contextDangerAt
    if (
      !compacting &&
      (!colorEnabled() || (ctx.active === null && !effortHasSplash(shared.effort) && !contextDanger))
    ) {
      return
    }
    animationFrame = (animationFrame + 1) % 100_000
    ctx.set({ type: 'animation.frame', frame: animationFrame })
  }, 200)

  const failTerminal = (reason: unknown): void => {
    const error = reason instanceof Error ? reason : new Error(String(reason))
    process.stderr.write(`${error.stack ?? error.message}\n`)
    const message = error.message.replace(/\p{Cc}/gu, ' ')
    process.stdout.write(
      `${ctx.copy().common.crashNotice(message, path.join(xationHome(), 'logs', 'kernel.log'))}\n`,
    )
    process.exit(1)
  }
  installTerminalGuard(process, restoreTerminal, failTerminal)
  syncTitle()

  return ctx
}
