import { xationHome } from '../../../sdk/src/index.ts'
import {
  clampSelect,
  colorEnabled,
  contextTone,
  createTheme,
  selectRows,
} from '../../../tui/src/index.ts'
import type { Key, Theme, ViewMessage } from '../../../tui/src/index.ts'
import { paintContextInfoLine, paintInfoLine } from '../info-line.ts'
import { messageOf } from '../message.ts'
import type { ModelRegistryState } from '../model-view.ts'
import { filterPanelLines, panelKeyAction } from '../panel-focus.ts'
import { loadRecap, saveRecap } from '../recap.ts'
import { buildHistoryMessages } from '../session-history.ts'
import { sessionUsageFromRecords } from '../session-usage.ts'
import {
  applyModelState,
  executeCommand,
  mcpSource,
  pluginDetails,
  pluginStatus,
  runTool,
  storageLabel,
} from '../shared.ts'
import type { SessionRecord, SessionSummary } from '../shared.ts'
import { REWIND_MODES } from './context.ts'
import type { InteractiveContext, RewindMode, StorageAction } from './context.ts'

export function createPanels(
  ctx: InteractiveContext,
  settingsTabsCount: () => number,
  renderSettingsModal: () => void,
) {
  const { shared } = ctx
  const { clients } = shared

  function infoLines(text: string | undefined): string[] {
    return filterPanelLines(
      (text ?? ctx.copy().panels.noContent).split('\n'),
      ctx.infoSearch,
      ctx.tuiConfig.language,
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
    const pct = ctx.state.contextPct
    const tone = pct === null ? theme.muted : contextTone(theme, pct, ctx.state.contextDangerAt)
    const filledText = '█'.repeat(filled)
    const paintedFill =
      pct !== null && pct >= ctx.state.contextDangerAt
        ? theme.bold(tone(filledText))
        : tone(filledText)
    return `${paintedFill}${theme.faint('░'.repeat(empty))}`
  }

  function infoHint(): string {
    const c = ctx.copy().panels
    if (ctx.infoFocus === 'tabs') return c.infoTabsHint
    if (ctx.infoFocus === 'search') return c.infoSearchHint
    return c.infoScrollHint
  }

  function infoMaxScroll(text: string | undefined): number {
    return Math.max(0, infoLines(text).length - Math.max(1, ctx.tuiConfig.panelHeight))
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
    if (ctx.infoFocus !== 'search' && key.type === 'text' && key.text === '/') {
      ctx.infoFocusBeforeSearch = ctx.infoFocus === 'content' ? 'content' : 'tabs'
      ctx.infoFocus = 'search'
      binding.render()
      return
    }

    if (ctx.infoFocus === 'search') {
      if (ctx.cancels(key, forceCancel)) {
        ctx.infoFocus = ctx.infoFocusBeforeSearch
        ctx.set({ type: 'scroll', scroll: 0 })
        binding.render()
        return
      }
      if (key.type === 'ctrl' && key.key === 'u') {
        ctx.infoSearch = ''
        ctx.set({ type: 'scroll', scroll: 0 })
        binding.render()
        return
      }
      if (key.type === 'backspace') {
        ctx.infoSearch = ctx.infoSearch.slice(0, -1)
        ctx.set({ type: 'scroll', scroll: 0 })
        binding.render()
        return
      }
      if (key.type === 'text') {
        ctx.infoSearch += key.text
        ctx.set({ type: 'scroll', scroll: 0 })
        binding.render()
        return
      }
    }

    if (ctx.cancels(key, forceCancel)) {
      binding.close()
      return
    }
    if (key.type === 'escape' || key.type === 'ctrl-c') return

    const action = panelKeyAction(
      {
        focus: ctx.infoFocus,
        index: binding.index(),
        count: binding.count,
        scroll: ctx.state.scroll,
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
        const before = ctx.infoFocus
        if (action.focus === 'search') {
          ctx.infoFocusBeforeSearch = before === 'content' ? 'content' : 'tabs'
        }
        ctx.infoFocus = action.focus
        if (action.focus === 'tabs' || (action.focus === 'content' && before === 'search')) {
          ctx.set({ type: 'scroll', scroll: 0 })
        }
        binding.render()
        return
      }
      case 'index':
        binding.setIndex(action.index)
        ctx.set({ type: 'scroll', scroll: 0 })
        binding.render()
        return
      case 'scroll':
        ctx.set({ type: 'scroll', scroll: action.scroll })
        return
      case 'refresh':
        binding.refresh()
        return
      case 'none':
        return
    }
  }

  function resetInfoPanel(): void {
    ctx.panelScrollBefore = ctx.state.scroll
    ctx.infoFocus = 'tabs'
    ctx.infoFocusBeforeSearch = 'tabs'
    ctx.infoSearch = ''
    ctx.set({ type: 'scroll', scroll: 0 })
  }

  function statusModal(): void {
    const c = ctx.copy().panels
    const tabs = [c.overview, c.version]
    ctx.statusIndex = clampSelect(ctx.statusIndex, tabs.length)
    const detail = ctx.statusTexts[ctx.statusIndex] ?? c.noContent
    const theme = createTheme(colorEnabled(), ctx.colors())
    ctx.set({
      type: 'modal',
      modal: {
        title: c.state,
        lines: [...paintedInfoLines(detail, theme), theme.faint(infoHint())],
        tabs,
        tabIndex: ctx.statusIndex,
        tabFocus: ctx.infoFocus,
        search: ctx.infoSearch,
        searchActive: ctx.infoFocus === 'search',
        searchPlaceholder: c.searchingStatus,
        pinned: 3,
        reserve: 1,
        dismissible: true,
      },
    })
    ctx.statusOpen = true
  }

  async function loadStatus(): Promise<void> {
    const c = ctx.copy().panels
    try {
      const [overview, version] = await Promise.all([
        executeCommand(shared, '/status', async () => true, undefined, ctx.copy()),
        executeCommand(shared, '/version', async () => true, undefined, ctx.copy()),
      ])
      ctx.statusTexts = [overview ?? c.statusUnavailable, version ?? c.versionUnavailable]
      if (ctx.statusOpen) statusModal()
    } catch (error) {
      ctx.statusTexts = [c.readStatusFailed(messageOf(error))]
      if (ctx.statusOpen) statusModal()
    }
  }

  async function openStatus(startIndex = 0): Promise<void> {
    const c = ctx.copy().panels
    resetInfoPanel()
    ctx.statusOpen = true
    ctx.statusIndex = startIndex
    ctx.statusTexts = []
    ctx.set({ type: 'modal', modal: { title: c.state, lines: [c.loadingStatus] } })
    await loadStatus()
  }

  function handleStatusKey(key: Key, forceCancel = false): void {
    handleInfoPanelKey(
      key,
      {
        count: 2,
        index: () => ctx.statusIndex,
        setIndex: (index) => {
          ctx.statusIndex = index
        },
        maxScroll: () => infoMaxScroll(ctx.statusTexts[ctx.statusIndex]),
        render: statusModal,
        close: () => {
          ctx.statusOpen = false
          ctx.set({ type: 'modal', modal: null })
          ctx.set({ type: 'scroll', scroll: ctx.panelScrollBefore })
        },
        refresh: () => void loadStatus(),
      },
      forceCancel,
    )
  }

  function pluginsModal(): void {
    const c = ctx.copy().panels
    const tabs = [c.installed, c.running, c.error]
    ctx.pluginsIndex = clampSelect(ctx.pluginsIndex, tabs.length)
    const detail = ctx.pluginsTexts[ctx.pluginsIndex] ?? c.noContent
    const theme = createTheme(colorEnabled(), ctx.colors())
    ctx.set({
      type: 'modal',
      modal: {
        title: c.plugin,
        lines: [...paintedInfoLines(detail, theme), theme.faint(infoHint())],
        tabs,
        tabIndex: ctx.pluginsIndex,
        tabFocus: ctx.infoFocus,
        search: ctx.infoSearch,
        searchActive: ctx.infoFocus === 'search',
        searchPlaceholder: c.searchingStatus,
        pinned: 3,
        reserve: 1,
        dismissible: true,
      },
    })
    ctx.pluginsOpen = true
  }

  async function loadPlugins(): Promise<void> {
    const c = ctx.copy().panels
    try {
      const status = await pluginStatus(clients)
      const installed =
        clients.market === undefined
          ? status.map((plugin) => ({ name: plugin.name, version: plugin.version }))
          : ((await clients.market.call('list', {})) as Array<{
              name: string
              version: string
            }>)
      const details = await pluginDetails(clients, ctx.copy())
      const failed = status.filter(
        (plugin) => plugin.state !== 'active' && plugin.state !== 'standby',
      )
      ctx.pluginsTexts = [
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
      if (ctx.pluginsOpen) pluginsModal()
    } catch (error) {
      ctx.pluginsTexts = [c.readPluginsFailed(messageOf(error))]
      if (ctx.pluginsOpen) pluginsModal()
    }
  }

  async function openPlugins(): Promise<void> {
    const c = ctx.copy().panels
    resetInfoPanel()
    ctx.pluginsOpen = true
    ctx.pluginsIndex = 0
    ctx.pluginsTexts = []
    ctx.set({ type: 'modal', modal: { title: c.plugin, lines: [c.loadingPlugins] } })
    await loadPlugins()
  }

  function handlePluginsKey(key: Key, forceCancel = false): void {
    handleInfoPanelKey(
      key,
      {
        count: 3,
        index: () => ctx.pluginsIndex,
        setIndex: (index) => {
          ctx.pluginsIndex = index
        },
        maxScroll: () => infoMaxScroll(ctx.pluginsTexts[ctx.pluginsIndex]),
        render: pluginsModal,
        close: () => {
          ctx.pluginsOpen = false
          ctx.set({ type: 'modal', modal: null })
          ctx.set({ type: 'scroll', scroll: ctx.panelScrollBefore })
        },
        refresh: () => void loadPlugins(),
      },
      forceCancel,
    )
  }

  function mcpModal(): void {
    const c = ctx.copy().panels
    const tabs = [c.server, c.tools, c.config, c.warnings]
    ctx.mcpIndex = clampSelect(ctx.mcpIndex, tabs.length)
    const detail = ctx.mcpTexts[ctx.mcpIndex] ?? c.noContent
    const theme = createTheme(colorEnabled(), ctx.colors())
    ctx.set({
      type: 'modal',
      modal: {
        title: 'MCP',
        lines: [...paintedInfoLines(detail, theme), theme.faint(infoHint())],
        tabs,
        tabIndex: ctx.mcpIndex,
        tabFocus: ctx.infoFocus,
        search: ctx.infoSearch,
        searchActive: ctx.infoFocus === 'search',
        searchPlaceholder: c.searchingStatus,
        pinned: 3,
        reserve: 1,
        dismissible: true,
      },
    })
    ctx.mcpOpen = true
  }

  async function loadMcp(): Promise<void> {
    const c = ctx.copy().panels
    try {
      const sources = (await clients.tools.call('sources', {})) as unknown
      const entry = mcpSource(sources)
      if (entry === undefined) {
        ctx.mcpTexts = [
          ctx.copy().command.mcpPluginMissing,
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
        ctx.mcpTexts = [
          configured.length > 0
            ? configured.map((name) => `${connected.has(name) ? '✓' : '✗'} ${name}`).join('\n')
            : c.noServers,
          toolsList.length > 0 ? toolsList.join('\n') : c.noMcpTools,
          files.length > 0 ? files.join('\n') : c.noConfigFiles,
          warnings.length > 0 ? warnings.join('\n') : c.noWarnings,
        ]
      }
      if (ctx.mcpOpen) mcpModal()
    } catch (error) {
      ctx.mcpTexts = [c.readMcpFailed(messageOf(error))]
      if (ctx.mcpOpen) mcpModal()
    }
  }

  async function openMcp(): Promise<void> {
    const c = ctx.copy().panels
    resetInfoPanel()
    ctx.mcpOpen = true
    ctx.mcpIndex = 0
    ctx.mcpTexts = []
    ctx.set({ type: 'modal', modal: { title: 'MCP', lines: [c.loadingMcp] } })
    await loadMcp()
  }

  function handleMcpKey(key: Key, forceCancel = false): void {
    handleInfoPanelKey(
      key,
      {
        count: 4,
        index: () => ctx.mcpIndex,
        setIndex: (index) => {
          ctx.mcpIndex = index
        },
        maxScroll: () => infoMaxScroll(ctx.mcpTexts[ctx.mcpIndex]),
        render: mcpModal,
        close: () => {
          ctx.mcpOpen = false
          ctx.set({ type: 'modal', modal: null })
          ctx.set({ type: 'scroll', scroll: ctx.panelScrollBefore })
        },
        refresh: () => void loadMcp(),
      },
      forceCancel,
    )
  }

  function contextModal(): void {
    const c = ctx.copy().panels
    const tabs = [c.occupancy, c.details]
    ctx.contextIndex = clampSelect(ctx.contextIndex, tabs.length)
    const detail = ctx.contextTexts[ctx.contextIndex] ?? c.noContent
    const theme = createTheme(colorEnabled(), ctx.colors())
    const lines = infoLines(detail).map((line, index) =>
      ctx.contextIndex === 0 && index === 0
        ? paintContextBar(line, theme)
        : ctx.contextIndex === 0
          ? paintContextInfoLine(line, theme, ctx.state.contextPct, ctx.state.contextDangerAt)
          : paintInfoLine(line, theme),
    )
    ctx.set({
      type: 'modal',
      modal: {
        title: c.context,
        lines: [...lines, theme.faint(infoHint())],
        tabs,
        tabIndex: ctx.contextIndex,
        tabFocus: ctx.infoFocus,
        search: ctx.infoSearch,
        searchActive: ctx.infoFocus === 'search',
        searchPlaceholder: c.searchingStatus,
        pinned: 3,
        reserve: 1,
        dismissible: true,
      },
    })
    ctx.contextOpen = true
  }

  async function loadContext(): Promise<void> {
    const c = ctx.copy().panels
    try {
      const window = await ctx.modelContextWindow()
      const pct = ctx.state.contextPct
      const barWidth = 36
      const filled =
        pct === null ? 0 : Math.max(0, Math.min(barWidth, Math.round((pct / 100) * barWidth)))
      const bar = `${'█'.repeat(filled)}${'░'.repeat(barWidth - filled)}`
      const report = await ctx.contextReport(window)
      ctx.contextTexts = [[bar, ...report.occupancy].join('\n'), report.details.join('\n')]
      if (ctx.contextOpen) contextModal()
    } catch (error) {
      ctx.contextTexts = [c.readContextFailed(messageOf(error))]
      if (ctx.contextOpen) contextModal()
    }
  }

  async function openContext(): Promise<void> {
    const c = ctx.copy().panels
    resetInfoPanel()
    ctx.contextOpen = true
    ctx.contextIndex = 0
    ctx.contextTexts = []
    ctx.set({ type: 'modal', modal: { title: c.context, lines: [c.loadingContext] } })
    await loadContext()
  }

  function handleContextKey(key: Key, forceCancel = false): void {
    handleInfoPanelKey(
      key,
      {
        count: 2,
        index: () => ctx.contextIndex,
        setIndex: (index) => {
          ctx.contextIndex = index
        },
        maxScroll: () => infoMaxScroll(ctx.contextTexts[ctx.contextIndex]),
        render: contextModal,
        close: () => {
          ctx.contextOpen = false
          ctx.set({ type: 'modal', modal: null })
          ctx.set({ type: 'scroll', scroll: ctx.panelScrollBefore })
        },
        refresh: () => void loadContext(),
      },
      forceCancel,
    )
  }

  function selectPanelTab(index: number): boolean {
    if (ctx.statusOpen) {
      ctx.statusIndex = clampSelect(index, 2)
      ctx.infoFocus = 'tabs'
      ctx.set({ type: 'scroll', scroll: 0 })
      statusModal()
      return true
    }
    if (ctx.pluginsOpen) {
      ctx.pluginsIndex = clampSelect(index, 3)
      ctx.infoFocus = 'tabs'
      ctx.set({ type: 'scroll', scroll: 0 })
      pluginsModal()
      return true
    }
    if (ctx.mcpOpen) {
      ctx.mcpIndex = clampSelect(index, 4)
      ctx.infoFocus = 'tabs'
      ctx.set({ type: 'scroll', scroll: 0 })
      mcpModal()
      return true
    }
    if (ctx.contextOpen) {
      ctx.contextIndex = clampSelect(index, 2)
      ctx.infoFocus = 'tabs'
      ctx.set({ type: 'scroll', scroll: 0 })
      contextModal()
      return true
    }
    if (ctx.settingsOpen) {
      ctx.settingsTab = clampSelect(index, settingsTabsCount())
      ctx.settingsFocus = 'tabs'
      ctx.settingsIndex = 0
      renderSettingsModal()
      return true
    }
    return false
  }

  function historyMessages(records: readonly SessionRecord[]): ViewMessage[] {
    shared.sessionInput = 0
    shared.sessionOutput = 0
    for (const record of records) {
      shared.sessionInput += record.usage?.inputTokens ?? 0
      shared.sessionOutput += record.usage?.outputTokens ?? 0
    }
    return buildHistoryMessages(records, ctx.tuiConfig.language, ctx.formatWorked)
  }

  function sessionLabel(summary: SessionSummary): string {
    const preview = summary.preview.length > 0 ? `  ${summary.preview}` : ''
    const storage =
      summary.storage === undefined ? '' : `[${storageLabel(summary.storage, ctx.copy())}] `
    return ctx.copy().sessions.entry(storage, summary.id, summary.turns, preview)
  }

  function sessionsModal(): void {
    const c = ctx.copy().sessions
    const theme = createTheme(colorEnabled(), ctx.colors())
    const query = ctx.sessionSearch.trim().toLowerCase()
    ctx.sessionVisible =
      query.length === 0
        ? ctx.sessionChoices
        : ctx.sessionChoices.filter((summary) => sessionLabel(summary).toLowerCase().includes(query))
    ctx.sessionIndex = clampSelect(ctx.sessionIndex, ctx.sessionVisible.length)
    const rows = selectRows(
      {
        options: ctx.sessionVisible.map((summary) => ({ label: sessionLabel(summary) })),
        index: ctx.sessionIndex,
        showSelection: !ctx.sessionSearchActive,
        width: Math.max(1, ctx.terminal.columns - 3),
      },
      theme,
    )
    ctx.set({
      type: 'modal',
      modal: {
        title: c.title,
        lines: [
          ...rows.map((row) => row.text),
          theme.faint(ctx.sessionSearchActive ? c.filterHint : c.selectHint),
        ],
        selectCount: rows.length,
        selectIndices: rows.map((row) => row.index),
        search: ctx.sessionSearch,
        searchActive: ctx.sessionSearchActive,
        searchPlaceholder: c.searchPlaceholder,
        pinned: 2,
        reserve: 1,
        dismissible: true,
        ensureVisible: ctx.sessionIndex,
      },
    })
    ctx.sessionsOpen = true
  }

  async function openSessions(): Promise<void> {
    try {
      const list = (await clients.loop.call('sessions', {})) as SessionSummary[]
      if (!Array.isArray(list) || list.length === 0) {
        ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().sessions.noSaved })
        return
      }
      ctx.sessionChoices = list
      ctx.sessionVisible = list
      ctx.sessionIndex = 0
      ctx.sessionSearch = ''
      ctx.sessionSearchActive = false
      ctx.settingsOpen = false
      sessionsModal()
    } catch (error) {
      ctx.setError(ctx.copy().sessions.readFailed(messageOf(error)))
    }
  }

  function cancelIdleRecap(): void {
    if (ctx.recapTimer !== null) {
      clearTimeout(ctx.recapTimer)
      ctx.recapTimer = null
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
    ctx.set({
      type: 'block.append', kind: 'system',
      text:
        when.length > 0
          ? ctx.copy().sessions.recapWithTime(when, recap.text)
          : ctx.copy().sessions.recap(recap.text),
    })
  }

  async function runIdleRecap(): Promise<void> {
    ctx.recapTimer = null
    try {
      const stored = (await clients.settings.call('all', {})) as Record<string, string>
      if ((stored['recap.enabled'] ?? 'on') === 'off') return
      if (ctx.active !== null) return
      const before = (await clients.loop.call('sessionInfo', {})) as {
        id?: string
        messages?: number
      }
      const id = before.id ?? ''
      const messages = before.messages ?? 0
      if (id.length === 0 || messages <= 0) return
      const text = await clients.generateRecapText(ctx.tuiConfig.language)
      if (text === null || ctx.active !== null) return
      const after = (await clients.loop.call('sessionInfo', {})) as {
        id?: string
        messages?: number
      }
      if ((after.id ?? '') !== id || (after.messages ?? 0) !== messages) return
      saveRecap(xationHome(), id, messages, text)
      ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().sessions.recap(text) })
    } catch (error) {
      ctx.setError(ctx.copy().sessions.autoRecapFailed(messageOf(error)))
    }
  }

  function scheduleIdleRecap(): void {
    cancelIdleRecap()
    ctx.recapTimer = setTimeout(() => {
      void runIdleRecap()
    }, recapDelay())
    ctx.recapTimer.unref()
  }

  async function clearOverride(): Promise<void> {
    if (clients.modelProfiles === undefined) return
    if (!shared.modelStateLoaded || shared.modelState.sessionOverride === null) return
    const next = (await clients.modelProfiles.call(
      'clearSessionOverride',
      {},
    )) as ModelRegistryState
    applyModelState(shared, next)
  }

  async function resumeSession(input: {
    readonly sessionId?: string
    readonly latest?: boolean
  }): Promise<void> {
    if (ctx.active !== null) {
      ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().sessions.resumeBlocked })
      return
    }
    try {
      const data = (await clients.loop.call('resume', input)) as {
        id: string
        records: SessionRecord[]
      }
      await clearOverride()
      ctx.set({ type: 'status', status: { model: shared.modelName } })
      ctx.set({ type: 'effort', effort: shared.effort })
      const contextWindow = await ctx.modelContextWindow()
      ctx.sessionsOpen = false
      shared.lastAnswer = ''
      ctx.set({ type: 'modal', modal: null })
      ctx.set({ type: 'history', messages: historyMessages(data.records) })
      ctx.set({ type: 'usage', ...sessionUsageFromRecords(data.records, contextWindow) })
      showStoredRecap(data.id)
    } catch (error) {
      ctx.setError(ctx.copy().sessions.resumeFailed(messageOf(error)))
    }
  }

  function chooseSession(index: number): void {
    const summary = ctx.sessionVisible[clampSelect(index, ctx.sessionVisible.length)]
    if (summary === undefined) return
    ctx.sessionsOpen = false
    ctx.set({ type: 'modal', modal: null })
    void resumeSession({ sessionId: summary.id })
  }

  function handleSessionsKey(key: Key, forceCancel = false): void {
    if (ctx.sessionSearchActive) {
      if (ctx.cancels(key, forceCancel) || key.type === 'down' || key.type === 'enter') {
        ctx.sessionSearchActive = false
      } else if (key.type === 'backspace') {
        ctx.sessionSearch = ctx.sessionSearch.slice(0, -1)
        ctx.sessionIndex = 0
      } else if (key.type === 'text') {
        ctx.sessionSearch += key.text
        ctx.sessionIndex = 0
      } else {
        return
      }
      sessionsModal()
      return
    }

    if (ctx.cancels(key, forceCancel)) {
      ctx.sessionsOpen = false
      ctx.set({ type: 'modal', modal: null })
      return
    }
    if (key.type === 'text' && key.text === '/') {
      ctx.sessionSearchActive = true
      sessionsModal()
      return
    }
    if (key.type === 'up' && ctx.sessionIndex === 0) {
      ctx.sessionSearchActive = true
      sessionsModal()
      return
    }
    if (key.type === 'up' || key.type === 'down') {
      ctx.sessionIndex =
        key.type === 'up'
          ? Math.max(0, ctx.sessionIndex - 1)
          : Math.min(Math.max(0, ctx.sessionVisible.length - 1), ctx.sessionIndex + 1)
      sessionsModal()
      return
    }
    if (key.type === 'enter') chooseSession(ctx.sessionIndex)
  }

  function rewindLabel(record: SessionRecord): string {
    const when = record.at === undefined ? '' : `${new Date(record.at).toLocaleTimeString()}  `
    const preview = record.content.replace(/\s+/g, ' ').trim().slice(0, 80)
    return `${when}${preview.length > 0 ? preview : ctx.copy().rewind.emptyMessage}`
  }

  function rewindModal(): void {
    const c = ctx.copy().rewind
    const theme = createTheme(colorEnabled(), ctx.colors())
    const rows = selectRows(
      {
        options: ctx.rewindChoices.map((choice) => ({ label: rewindLabel(choice.record) })),
        index: ctx.rewindIndex,
        width: Math.max(1, ctx.terminal.columns - 3),
      },
      theme,
    )
    ctx.set({
      type: 'modal',
      modal: {
        title: c.title,
        lines: [...rows.map((row) => row.text), theme.faint(c.selectHint)],
        selectCount: ctx.rewindChoices.length,
        pinned: 1,
        reserve: 1,
        dismissible: true,
        ensureVisible: ctx.rewindIndex,
      },
    })
    ctx.rewindOpen = true
  }

  async function openRewind(): Promise<void> {
    if (ctx.active !== null) {
      ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().rewind.blocked })
      return
    }
    try {
      const records = (await clients.loop.call('history', {})) as SessionRecord[]
      ctx.rewindChoices = records
        .map((record, index) => ({ index, record }))
        .filter((entry) => entry.record.role === 'user')
      if (ctx.rewindChoices.length === 0) {
        ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().rewind.noUserMessages })
        return
      }
      ctx.rewindIndex = ctx.rewindChoices.length - 1
      ctx.rewindActionOpen = false
      ctx.rewindTarget = null
      ctx.settingsOpen = false
      ctx.sessionsOpen = false
      ctx.providerOpen = false
      rewindModal()
    } catch (error) {
      ctx.setError(ctx.copy().rewind.readFailed(messageOf(error)))
    }
  }

  function rewindActionModal(): void {
    const c = ctx.copy().rewind
    const theme = createTheme(colorEnabled(), ctx.colors())
    const rows = selectRows(
      {
        options: REWIND_MODES.map((entry) => ({ label: c.actions[entry] })),
        index: ctx.rewindActionIndex,
        width: Math.max(1, ctx.terminal.columns - 3),
      },
      theme,
    )
    ctx.set({
      type: 'modal',
      modal: {
        title: c.actionTitle,
        lines: [...rows.map((row) => row.text), theme.faint(c.actionHint)],
        selectCount: REWIND_MODES.length,
        pinned: 1,
        reserve: 1,
        dismissible: true,
        ensureVisible: ctx.rewindActionIndex,
      },
    })
  }

  function chooseRewindTarget(index: number): void {
    const choice = ctx.rewindChoices[clampSelect(index, ctx.rewindChoices.length)]
    if (choice === undefined) return
    ctx.rewindTarget = choice
    ctx.rewindOpen = false
    ctx.rewindActionOpen = true
    ctx.rewindActionIndex = 0
    rewindActionModal()
  }

  async function executeRewind(mode: RewindMode): Promise<void> {
    const c = ctx.copy().rewind
    const target = ctx.rewindTarget
    ctx.rewindOpen = false
    ctx.rewindActionOpen = false
    ctx.rewindTarget = null
    ctx.set({ type: 'modal', modal: null })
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
          messages.push(await runTool(clients, 'rewind', { at: target.record.at }))
        }
      }

      if (withConversation) {
        const result = (await clients.loop.call('rewind', {
          index: target.index,
          summarize,
        })) as {
          records: SessionRecord[]
          editorText: string
          dropped: number
          summarized: boolean
          id: string
        }
        await clearOverride()
        ctx.set({ type: 'status', status: { model: shared.modelName } })
        ctx.set({ type: 'effort', effort: shared.effort })
        shared.lastAnswer = ''
        const contextWindow = await ctx.modelContextWindow()
        ctx.set({ type: 'history', messages: historyMessages(result.records) })
        ctx.set({ type: 'usage', ...sessionUsageFromRecords(result.records, contextWindow) })
        if (result.editorText.length > 0) {
          ctx.editor = {
            ...ctx.editor,
            text: result.editorText,
            cursor: result.editorText.length,
            historyIndex: -1,
            draft: null,
          }
          ctx.set({ type: 'input', text: result.editorText })
          ctx.set({ type: 'cursor', cursor: result.editorText.length })
        }
        messages.push(
          result.summarized
            ? c.summarized(result.dropped, result.id)
            : c.notSummarized(result.dropped, summarize, result.id),
        )
      }

      ctx.set({ type: 'block.append', kind: 'system', text: messages.join('\n') })
    } catch (error) {
      ctx.setError(c.failed(messageOf(error)))
    }
  }

  function handleRewindKey(key: Key, forceCancel = false): void {
    if (ctx.cancels(key, forceCancel)) {
      ctx.rewindOpen = false
      ctx.set({ type: 'modal', modal: null })
      return
    }
    if (key.type === 'up' || key.type === 'down') {
      ctx.rewindIndex =
        key.type === 'up'
          ? Math.max(0, ctx.rewindIndex - 1)
          : Math.min(Math.max(0, ctx.rewindChoices.length - 1), ctx.rewindIndex + 1)
      rewindModal()
      return
    }
    if (key.type === 'enter') chooseRewindTarget(ctx.rewindIndex)
  }

  function handleRewindActionKey(key: Key, forceCancel = false): void {
    if (ctx.cancels(key, forceCancel)) {
      ctx.rewindActionOpen = false
      ctx.rewindOpen = true
      rewindModal()
      return
    }
    if (key.type === 'up' || key.type === 'down') {
      ctx.rewindActionIndex =
        key.type === 'up'
          ? Math.max(0, ctx.rewindActionIndex - 1)
          : Math.min(REWIND_MODES.length - 1, ctx.rewindActionIndex + 1)
      rewindActionModal()
      return
    }
    if (key.type === 'enter') {
      const selected = REWIND_MODES[ctx.rewindActionIndex]
      if (selected !== undefined) void executeRewind(selected)
    }
  }

  async function doClear(storage?: string): Promise<void> {
    const c = ctx.copy()
    try {
      const result = (await clients.loop.call(
        'clear',
        storage === undefined ? {} : { storage },
      )) as { id: string }
      await clearOverride()
      ctx.set({ type: 'status', status: { model: shared.modelName } })
      ctx.set({ type: 'effort', effort: shared.effort })
      shared.lastAnswer = ''
      shared.sessionInput = 0
      shared.sessionOutput = 0
      ctx.set({ type: 'history', messages: [] })
      ctx.set({
        type: 'usage',
        inputTokens: 0,
        outputTokens: 0,
        contextWindow: 0,
        sessionTokens: 0,
      })
      ctx.set({ type: 'status', status: { tokens: 0 } })
      ctx.set({
        type: 'block.append', kind: 'system',
        text: c.storagePanel.started(
          result.id,
          storage === undefined ? null : storageLabel(storage, c),
        ),
      })
    } catch (error) {
      ctx.setError(c.storagePanel.startFailed(messageOf(error)))
    }
  }

  async function doConvert(sessionId: string, storage: string): Promise<void> {
    const c = ctx.copy().storagePanel
    try {
      const result = (await clients.loop.call('convertSession', { sessionId, storage })) as {
        readonly from: string
        readonly to: string
        readonly records: number
        readonly converted: boolean
      }
      ctx.set({
        type: 'block.append', kind: 'system',
        text: result.converted
          ? c.converted(
              sessionId,
              storageLabel(result.from, ctx.copy()),
              storageLabel(result.to, ctx.copy()),
              result.records,
            )
          : c.alreadyUses(sessionId, storageLabel(result.to, ctx.copy())),
      })
    } catch (error) {
      ctx.setError(c.convertFailed(messageOf(error)))
    }
  }

  async function runStorageAction(action: StorageAction, storage: string): Promise<void> {
    if (action.type === 'clear') await doClear(storage)
    else await doConvert(action.sessionId, storage)
  }

  function storageModal(): void {
    const c = ctx.copy().storagePanel
    const theme = createTheme(colorEnabled(), ctx.colors())
    const rows = selectRows(
      {
        options: ctx.storageChoices.map((name) => ({ label: storageLabel(name, ctx.copy()) })),
        index: ctx.storageIndex,
        width: Math.max(1, ctx.terminal.columns - 3),
      },
      theme,
    )
    ctx.set({
      type: 'modal',
      modal: {
        title: ctx.storageAction?.type === 'convert' ? c.convertTo : c.newSessionStorage,
        lines: [...rows.map((row) => row.text), theme.faint(c.hint)],
        selectCount: ctx.storageChoices.length,
        pinned: 1,
        reserve: 1,
        dismissible: true,
        ensureVisible: ctx.storageIndex,
      },
    })
    ctx.storageOpen = true
  }

  async function openStorageChoice(action: StorageAction): Promise<void> {
    try {
      const info = (await clients.loop.call('sessionBackends', {})) as {
        available?: string[]
        default?: string
      }
      const available = Array.isArray(info.available) ? info.available : []
      if (available.length === 0) {
        ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().storagePanel.noStoragePlugins })
        return
      }
      if (available.length === 1) {
        const only = available[0]
        if (only !== undefined) await runStorageAction(action, only)
        return
      }
      ctx.storageChoices = available
      ctx.storageIndex = Math.max(0, available.indexOf(info.default ?? ''))
      ctx.storageAction = action
      ctx.settingsOpen = false
      ctx.sessionsOpen = false
      ctx.providerOpen = false
      storageModal()
    } catch (error) {
      ctx.setError(ctx.copy().storagePanel.readFailed(messageOf(error)))
    }
  }

  function chooseStorage(index: number): void {
    const name = ctx.storageChoices[clampSelect(index, ctx.storageChoices.length)]
    const action = ctx.storageAction
    ctx.storageOpen = false
    ctx.storageAction = null
    ctx.set({ type: 'modal', modal: null })
    if (name === undefined || action === null) return
    void runStorageAction(action, name)
  }

  function handleStorageKey(key: Key, forceCancel = false): void {
    if (ctx.cancels(key, forceCancel)) {
      ctx.storageOpen = false
      ctx.storageAction = null
      ctx.set({ type: 'modal', modal: null })
      return
    }
    if (key.type === 'up' || key.type === 'down') {
      ctx.storageIndex =
        key.type === 'up'
          ? Math.max(0, ctx.storageIndex - 1)
          : Math.min(Math.max(0, ctx.storageChoices.length - 1), ctx.storageIndex + 1)
      storageModal()
      return
    }
    if (key.type === 'enter') chooseStorage(ctx.storageIndex)
  }

  async function maybeAskInitialStorage(): Promise<void> {
    if (shared.storagePluginCount < 2) return
    if ((process.env['XATION_RESUME'] ?? '').length > 0) return
    if ((process.env['XATION_SESSION_STORAGE'] ?? '').length > 0) return
    try {
      const exists = (await clients.loop.call('sessionExists', {})) as { exists?: boolean }
      if (exists.exists === true) return
      const info = (await clients.loop.call('sessionBackends', {})) as { available?: string[] }
      if (!Array.isArray(info.available) || info.available.length < 2) return
      await openStorageChoice({ type: 'clear' })
    } catch {
      // 存储列表不可用时照常启动；首条消息会用默认后端
    }
  }

  async function showStorage(): Promise<void> {
    const c = ctx.copy()
    try {
      const info = (await clients.loop.call('sessionBackends', {})) as {
        available?: string[]
        default?: string
      }
      const current = (await clients.loop.call('sessionStorage', {})) as { storage?: string | null }
      const available = Array.isArray(info.available) ? info.available : []
      if (available.length === 0) {
        ctx.set({ type: 'block.append', kind: 'system', text: c.storagePanel.noStoragePlugins })
        return
      }
      ctx.set({
        type: 'block.append', kind: 'system',
        text: [
          c.command.storageAvailable(
            available.map((storage) => storageLabel(storage, c)).join(c.common.listSeparator),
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
      ctx.setError(c.storagePanel.readFailed(messageOf(error)))
    }
  }

  async function handleConvertCommand(rest: string): Promise<void> {
    const parts = rest.split(/\s+/).filter((part) => part.length > 0)
    const storage = parts[0] ?? ''
    const target = parts[1] ?? 'current'
    let sessionId = target
    if (sessionId === 'current' || sessionId.length === 0) {
      const info = (await clients.loop.call('sessionInfo', {})) as { id?: string }
      sessionId = info.id ?? ''
    }
    if (sessionId.length === 0) {
      ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().storagePanel.noSessionToConvert })
      return
    }
    if (storage.length === 0) {
      await openStorageChoice({ type: 'convert', sessionId })
      return
    }
    await doConvert(sessionId, storage)
  }

  ctx.hooks.cancelIdleRecap = cancelIdleRecap
  ctx.hooks.scheduleIdleRecap = scheduleIdleRecap

  return {
    statusModal,
    openStatus,
    handleStatusKey,
    pluginsModal,
    openPlugins,
    handlePluginsKey,
    mcpModal,
    openMcp,
    handleMcpKey,
    contextModal,
    openContext,
    handleContextKey,
    selectPanelTab,
    sessionsModal,
    openSessions,
    resumeSession,
    chooseSession,
    handleSessionsKey,
    rewindModal,
    openRewind,
    chooseRewindTarget,
    rewindActionModal,
    executeRewind,
    handleRewindKey,
    handleRewindActionKey,
    storageModal,
    openStorageChoice,
    doClear,
    showStorage,
    handleConvertCommand,
    chooseStorage,
    handleStorageKey,
    maybeAskInitialStorage,
    showStoredRecap,
    cancelIdleRecap,
    scheduleIdleRecap,
  }
}
