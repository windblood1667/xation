import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../../sdk/src/index.ts'
import type { EffortLevel } from '../contracts/chat-model/types.ts'
import {
  applyKey,
  blockBehaviorOf,
  clampSelect,
  commandSuggestions,
  completeCommand,
  createEditor,
  moveSelect,
  parseKeyChunk,
  writeMode,
} from '../../../tui/src/index.ts'
import type { Key, ListHit } from '../../../tui/src/index.ts'
import { copyToClipboard as copyText } from '../clipboard.ts'
import { extractCopySegments } from '../copy-segments.ts'
import { EFFORT_LEVELS, isEffortLevel } from '../effort-levels.ts'
import { resolveKeybinding } from '../keybindings.ts'
import { messageOf } from '../message.ts'
import { findProviderGroup } from '../model-view.ts'
import type { ModelRegistryState } from '../model-view.ts'
import { saveRecap } from '../recap.ts'
import { buildHistoryMessages } from '../session-history.ts'
import {
  applyModelState,
  copySegmentKindLabel,
  copySegmentSummary,
  currentWorkspacePath,
  ensureModelState,
  executeCommand,
  syncWorkspaceLocal,
} from '../shared.ts'
import type { Preset, SessionRecord, SharedState } from '../shared.ts'
import { WORKFLOW_COMMAND } from '../workflow-command.ts'
import { workflowCopy } from '../workflow-copy.ts'
import { createInteractiveContext, REWIND_MODES } from './context.ts'
import { createDialogs } from './dialogs.ts'
import { createPanels } from './panels.ts'
import { createSessionCommands } from './session-commands.ts'
import { createPickers } from './pickers.ts'
import { createSettingsPanel } from './settings-panel.ts'
import { createTurnRunner } from './turn-runner.ts'
import { createVoiceController } from './voice-controller.ts'

const KEY_SEQUENCE_FLUSH_MS = 30

function openExternal(url: string): void {
  if (!/^https?:\/\//.test(url)) return
  const command =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]]
  try {
    spawn(command[0] as string, command[1] as string[], {
      detached: true,
      stdio: 'ignore',
    }).unref()
  } catch {
    // 打开浏览器失败时不影响终端交互
  }
}

export function runInteractive(shared: SharedState): void {
  const { clients } = shared
  const ctx = createInteractiveContext(shared)
  const dialogs = createDialogs(ctx)
  const sessionCommands = createSessionCommands(ctx, dialogs)

  async function requestShutdown(): Promise<void> {
    if (clients.jobs === undefined) {
      ctx.shutdown()
      return
    }
    let runningCount = 0
    try {
      const list = (await clients.jobs.call('list', {})) as readonly { status?: string }[]
      runningCount = Array.isArray(list) ? list.filter((j) => j.status === 'running').length : 0
    } catch {
      // 查询后台任务失败时不阻塞正常退出
      ctx.shutdown()
      return
    }
    if (runningCount === 0) {
      ctx.shutdown()
      return
    }
    const zh = ctx.tuiConfig.language === 'zh-CN'
    const keepLabel = zh ? '保留在后台继续运行' : 'Keep running in background'
    const stopLabel = zh ? '停止全部后台任务并退出' : 'Stop all jobs and exit'
    const cancelLabel = zh ? '取消退出' : 'Cancel'
    const choice = await dialogs.chooseOption(
      zh
        ? `当前有 ${runningCount} 个后台任务正在运行，退出前如何处理？`
        : `${runningCount} background job(s) are still running. What should happen on exit?`,
      [keepLabel, stopLabel, cancelLabel],
    )
    if (choice === null || choice === cancelLabel) return
    if (choice === stopLabel) {
      try {
        await clients.jobs.call('stopAll', {})
      } catch {
        // 停止失败仍继续退出，避免卡死终端
      }
    }
    ctx.shutdown()
  }
  const settingsPanel = createSettingsPanel(ctx)
  const panels = createPanels(
    ctx,
    () => settingsPanel.settingsTabs().length,
    () => settingsPanel.settingsModal(),
  )
  const pickers = createPickers(ctx, {
    confirmDanger: dialogs.confirmDanger,
    openProviderForm: dialogs.openProviderForm,
  })
  const runner = createTurnRunner(ctx, {
    openAsk: dialogs.openAsk,
    openApproval: dialogs.openApproval,
    closeAsk: dialogs.closeAsk,
    beginSetup: dialogs.beginSetup,
  })
  const voice = createVoiceController(ctx)

  async function submit(text: string): Promise<void> {
    try {
      await submitInner(text)
    } catch (error) {
      ctx.setError(ctx.copy().view.failed(messageOf(error)))
    }
  }

  async function submitInner(text: string): Promise<void> {
    if (ctx.modelSwitch && !(await ctx.modelSwitch)) {
      ctx.editor = { ...ctx.editor, text, cursor: text.length, historyIndex: -1, draft: null }
      ctx.set({ type: 'input', text })
      ctx.set({ type: 'cursor', cursor: text.length })
      return
    }
    panels.cancelIdleRecap()

    if (text === '/voice' || text.startsWith('/voice ')) {
      const arg = text.slice('/voice'.length).trim()
      if (arg === 'cancel') {
        voice.cancel()
        return
      }
      if (arg === 'stop' && voice.isRecording()) {
        voice.toggle()
        return
      }
      if (arg.length > 0 && arg !== 'start') {
        await voice.transcribeFile(arg)
        return
      }
      voice.toggle()
      return
    }
    if (text === '/attach' || text.startsWith('/attach ')) {
      runner.handleAttach(text.slice('/attach'.length).trim())
      return
    }
    if (text === '/detach' || text.startsWith('/detach ')) {
      runner.handleDetach(text.slice('/detach'.length).trim())
      return
    }
    if (text === '/transcript') {
      ctx.set({ type: 'transcript', open: !ctx.state.transcript })
      return
    }
    if (text === '/tui' || text.startsWith('/tui ')) {
      const arg = text.slice('/tui'.length).trim()
      const current = ctx.state.mode === 'fullscreen' ? 'fullscreen' : 'classic'
      if (arg.length === 0) {
        ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.current(current) })
        return
      }
      if (arg === 'fullscreen') {
        ctx.set({ type: 'mode', mode: 'fullscreen' })
        ctx.set({ type: 'scroll', scroll: 0 })
        ctx.set({ type: 'unread', unread: 0 })
        writeMode('fullscreen')
        return
      }
      if (arg === 'default' || arg === 'classic' || arg === 'inline') {
        ctx.set({ type: 'mode', mode: 'inline' })
        ctx.set({ type: 'scroll', scroll: 0 })
        ctx.set({ type: 'unread', unread: 0 })
        writeMode('inline')
        return
      }
      ctx.setError(ctx.copy().view.unknown(arg))
      return
    }
    if (text === '/config' || text === '/settings') {
      await settingsPanel.openSettings()
      return
    }
    if (text === WORKFLOW_COMMAND || text.startsWith(`${WORKFLOW_COMMAND} `)) {
      try {
        await runner.handlePlanCommand(text.slice(WORKFLOW_COMMAND.length).trim())
      } catch (error) {
        ctx.setError(messageOf(error))
      }
      return
    }
    if (text === '/rewind') {
      await panels.openRewind()
      return
    }
    if (text === '/sessions' || text === '/resume') {
      await panels.openSessions()
      return
    }
    if (text.startsWith('/resume ')) {
      const arg = text.slice('/resume'.length).trim()
      if (arg.length === 0) await panels.openSessions()
      else if (arg === 'latest') await panels.resumeSession({ latest: true })
      else await panels.resumeSession({ sessionId: arg })
      return
    }
    if (text === '/init') {
      if (clients.workspace === undefined) {
        ctx.setError(ctx.tuiConfig.language === 'zh-CN' ? '未安装 workspace-ops 插件' : 'workspace-ops plugin is not installed')
        return
      }
      const result = (await clients.workspace.call('initMemory', {
        language: ctx.tuiConfig.language,
      })) as { message: string }
      ctx.set({ type: 'block.append', kind: 'system', text: result.message })
      return
    }
    if (text === '/storage') {
      await panels.showStorage()
      return
    }
    if (text === '/convert' || text.startsWith('/convert ')) {
      await panels.handleConvertCommand(text.slice('/convert'.length).trim())
      return
    }
    if (text === '/permissions' || text.startsWith('/permissions ')) {
      await sessionCommands.handlePermissionsCommand(text.slice('/permissions'.length).trim())
      return
    }
    if (text === '/rename' || text.startsWith('/rename ')) {
      await sessionCommands.handleRenameCommand(text.slice('/rename'.length).trim())
      return
    }
    if (text === '/search' || text.startsWith('/search ')) {
      await sessionCommands.handleSearchCommand(text.slice('/search'.length).trim())
      return
    }
    if (text === '/tree') {
      await sessionCommands.handleTreeCommand()
      return
    }
    if (text === '/cd' || text.startsWith('/cd ')) {
      const target = text.slice('/cd'.length).trim()
      if (target.length === 0) {
        ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.currentWorkspace(currentWorkspacePath()) })
        return
      }
      if (clients.workspace === undefined) {
        ctx.setError(ctx.tuiConfig.language === 'zh-CN' ? '未安装 workspace-ops 插件' : 'workspace-ops plugin is not installed')
        return
      }
      const result = (await clients.workspace.call('switch', {
        path: target,
        language: ctx.tuiConfig.language,
      })) as { ok: boolean; message: string; workspace?: string }
      if (result.ok) ctx.renderer.notify(result.message, 'status')
      else ctx.setError(result.message)
      if (result.ok && result.workspace !== undefined) {
        syncWorkspaceLocal(result.workspace)
        ctx.set({ type: 'cwd', text: result.workspace })
      }
      return
    }
    if (text === '/status') {
      await panels.openStatus(0)
      return
    }
    if (text === '/mcp') {
      await panels.openMcp()
      return
    }
    if (text === '/clear' || text.startsWith('/clear ')) {
      if (ctx.active !== null) {
        ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.busySession })
        return
      }
      const explicit = text.slice('/clear'.length).trim()
      if (explicit.length > 0) await panels.doClear(explicit)
      else await panels.openStorageChoice({ type: 'clear' })
      return
    }
    if (text === '/compact') {
      if (ctx.active !== null) {
        ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.busyCompact })
        return
      }
      const controller = new AbortController()
      ctx.active = controller
      const { signal } = controller
      try {
        ctx.set({ type: 'scroll', scroll: 0 })
        ctx.showCompaction({ phase: 'running' })
        const result = (await clients.loop.call('compact', {}, { signal, timeoutMs: 25_000 })) as {
          dropped: number
          messages: number
          summarized: boolean
        }
        signal.throwIfAborted()
        if (result.dropped === 0) {
          ctx.showCompaction({ phase: 'done', text: ctx.copy().command.compactNothing })
          return
        }
        const records = (await clients.loop.call('history', {}, { signal, timeoutMs: 5000 })) as SessionRecord[]
        signal.throwIfAborted()
        ctx.set({
          type: 'history',
          messages: buildHistoryMessages(records, ctx.tuiConfig.language, ctx.formatWorked),
        })
        ctx.set({
          type: 'usage',
          inputTokens: 0,
          outputTokens: 0,
          contextWindow: 0,
          sessionTokens: ctx.state.sessionTokens,
        })
        ctx.showCompaction({
          phase: result.summarized ? 'done' : 'failed',
          text: result.summarized
            ? ctx.copy().command.compactSummarized(result.dropped, result.messages)
            : ctx.copy().command.compactDropped(result.dropped, result.messages),
        })
      } catch (error) {
        if (signal.aborted) ctx.showCompaction({ phase: 'interrupted' })
        else ctx.showCompaction({ phase: 'failed', text: ctx.copy().view.failed(messageOf(error)) })
      } finally {
        ctx.active = null
        panels.scheduleIdleRecap()
      }
      return
    }
    if (text === '/recap') {
      if (ctx.active !== null) {
        ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.busyRecap })
        return
      }
      try {
        const recap = await clients.generateRecapText(ctx.tuiConfig.language)
        if (recap === null) {
          ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.noRecap })
          return
        }
        const info = (await clients.loop.call('sessionInfo', {})) as {
          id?: string
          messages?: number
        }
        if ((info.id ?? '').length > 0) {
          saveRecap(xationHome(), info.id ?? '', info.messages ?? 0, recap)
        }
        ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.recap(recap) })
      } catch (error) {
        ctx.setError(ctx.copy().view.recapFailed(messageOf(error)))
      }
      return
    }
    if (text === '/doctor') {
      ctx.set({ type: 'block.append', kind: 'system', text: (await runner.doctorReport()).join('\n') })
      return
    }
    if (text === '/autocompact' || text.startsWith('/autocompact ')) {
      await runner.handleAutocompact(text.slice('/autocompact'.length).trim())
      return
    }
    if (text === '/provider') {
      await pickers.openProviderPicker()
      return
    }
    if (text.startsWith('/provider ')) {
      const arg = text.slice('/provider'.length).trim()
      if (arg === 'add' || arg.startsWith('add ')) {
        const provider = arg.slice('add'.length).trim()
        if (provider.length === 0) await pickers.connectFlow()
        else await pickers.connectFlow({ provider })
        return
      }
      await ensureModelState(shared)
      const group = findProviderGroup(shared.modelState.groups, arg)
      if (group !== null) {
        pickers.editProvider(group)
        return
      }
      if (clients.setup === undefined) {
        ctx.setError(ctx.copy().view.providerUnknown(arg))
        return
      }
      try {
        const presets = (await clients.setup.call('presets', {
          language: ctx.tuiConfig.language,
        })) as Preset[]
        const preset = (Array.isArray(presets) ? presets : []).find(
          (entry) => entry.id === arg || entry.label === arg,
        )
        if (preset === undefined) {
          ctx.setError(ctx.copy().view.providerUnknown(arg))
          return
        }
        await pickers.connectFlow({
          provider: preset.label,
          baseUrl: preset.baseUrl,
          ...(preset.protocol === undefined ? {} : { protocol: preset.protocol }),
        })
      } catch (error) {
        ctx.setError(ctx.copy().view.readProvidersFailed(messageOf(error)))
      }
      return
    }
    if (text === '/connect') {
      await pickers.connectFlow()
      return
    }
    if (text.startsWith('/connect ')) {
      const provider = text.slice('/connect'.length).trim()
      if (provider.length === 0) await pickers.connectFlow()
      else await pickers.connectFlow({ provider })
      return
    }
    if (text === '/setup') {
      await dialogs.beginSetup()
      return
    }
    if (text === '/context') {
      await panels.openContext()
      return
    }
    if (text === '/usage') {
      if (!(await clients.available('usage-calendar'))) {
        ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().usage.pluginMissing })
        return
      }
      await ctx.usage.open(ctx.state.scroll)
      return
    }
    if (text === '/update') {
      const zh = ctx.tuiConfig.language === 'zh-CN'
      const updateClient = clients.update
      if (updateClient === undefined || !(await clients.available('update-checker'))) {
        ctx.set({
          type: 'block.append',
          kind: 'system',
          text: zh
            ? '未安装更新检查插件；安装或启用 update-checker 后可用 /update'
            : 'Update checker plugin is not installed; enable update-checker to use /update',
        })
        return
      }
      try {
        const result = (await updateClient.call('check', { force: true })) as {
          status: string
          currentVersion: string
          latestVersion?: string
          releaseUrl?: string
          checksumUrl?: string
          notes?: string
          error?: string
        }
        if (result.status === 'up-to-date') {
          ctx.set({
            type: 'block.append',
          kind: 'system',
            text: zh
              ? `已是最新版本：v${result.currentVersion}`
              : `Already up to date: v${result.currentVersion}`,
          })
        } else if (result.status === 'update-available') {
          const lines = [
            zh
              ? `发现新版本：v${result.latestVersion}（当前 v${result.currentVersion}）`
              : `Update available: v${result.latestVersion} (current v${result.currentVersion})`,
          ]
          if (result.releaseUrl) lines.push(result.releaseUrl)
          if (result.checksumUrl) lines.push(`SHA256: ${result.checksumUrl}`)
          if (result.notes) lines.push(result.notes)
          ctx.set({ type: 'block.append', kind: 'system', text: lines.join('\n') })
        } else {
          ctx.set({
            type: 'block.append',
          kind: 'system',
            text: zh
              ? `检查更新失败：${result.error ?? result.status}`
              : `Update check failed: ${result.error ?? result.status}`,
          })
        }
      } catch (error) {
        ctx.setError(messageOf(error))
      }
      return
    }
    if (text === '/model' || text === '/models') {
      pickers.openModels()
      return
    }
    if (text.startsWith('/model ') || text.startsWith('/models ')) {
      const arg = text.slice(text.indexOf(' ')).trim()
      if (arg.startsWith('--session') || arg === 'session' || arg.startsWith('session ')) {
        if (ctx.active !== null) {
          ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.switchWhileBusy })
          return
        }
        if (clients.modelProfiles === undefined) {
          ctx.setError(ctx.copy().command.modelNotConfigured)
          return
        }
        try {
          const result = (await clients.modelProfiles.call('sessionCommand', {
            rest: arg,
            language: ctx.tuiConfig.language,
          })) as { handled: boolean; output: string; state: ModelRegistryState }
          applyModelState(shared, result.state)
          if (result.handled && result.output.length > 0) {
            ctx.set({ type: 'block.append', kind: 'system', text: result.output })
          }
          ctx.set({ type: 'status', status: { model: shared.modelName, mode: shared.mode } })
          ctx.set({ type: 'effort', effort: shared.effort })
        } catch (error) {
          ctx.setError(messageOf(error))
        }
        return
      }
      if (arg === 'protocol') {
        await ensureModelState(shared)
        ctx.set({
          type: 'block.append', kind: 'system',
          text: ctx.copy().command.currentProtocol(
            shared.modelState.active.protocol,
            shared.modelState.availableProtocols,
          ),
        })
        return
      }
      if (arg.startsWith('protocol ')) {
        await pickers.changeModelProtocol(arg.slice('protocol'.length).trim())
        return
      }
      if (arg.length === 0) return
      await pickers.chooseModelByText(arg)
      return
    }
    if (text === '/mode') {
      const choice = await dialogs.chooseOption(ctx.copy().view.currentMode(shared.mode), shared.modes, text)
      if (choice === null) return
      try {
        await ctx.applyMode(choice)
      } catch (error) {
        ctx.setError(messageOf(error))
      }
      return
    }
    if (text === '/effort' || text.startsWith('/effort ')) {
      const arg = text.slice('/effort'.length).trim()
      if (arg.length === 0) {
        const effortOptions = shared.effortLevels.join(' / ') || ctx.copy().view.noEffortOptions
        const choice = await dialogs.chooseOption(
          ctx.copy().view.currentEffort(shared.effort ?? 'off', effortOptions),
          ['off', ...shared.effortLevels],
          text,
        )
        if (choice === null) return
        await ctx.saveEffort(choice === 'off' ? null : (choice as EffortLevel))
        return
      }
      if (arg === 'off') {
        await ctx.saveEffort(null)
        return
      }
      if (!isEffortLevel(arg)) {
        ctx.setError(ctx.copy().view.effortUnknown(arg, EFFORT_LEVELS.join('|')))
        return
      }
      if (!shared.effortLevels.includes(arg)) {
        const effortOptions = shared.effortLevels.join(' / ') || ctx.copy().view.noEffortOptions
        ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.effortUnsupported(arg, effortOptions) })
        return
      }
      await ctx.saveEffort(arg)
      return
    }
    if (text === '/plugins') {
      await panels.openPlugins()
      return
    }
    if (text === '/copy') {
      const answer = shared.lastAnswer.trim()
      const c = ctx.copy()
      if (answer.length === 0) {
        ctx.set({ type: 'block.append', kind: 'system', text: c.command.copyNothing })
        return
      }
      const segments = extractCopySegments(answer)
      if (segments.length <= 1) {
        try {
          copyText(answer, c)
          ctx.renderer.notify(c.command.copied(answer.length), 'tree')
        } catch (error) {
          ctx.setError(messageOf(error))
        }
        return
      }
      const labels = segments.map((segment) => copySegmentSummary(segment, c))
      const choice = await dialogs.chooseOption(c.command.copyPickTitle, labels, '/copy')
      if (choice === null) return
      const segment = segments[Number(choice.split('.')[0]) - 1]
      if (segment === undefined) return
      try {
        copyText(segment.text, c)
        ctx.renderer.notify(
          c.command.copiedSegment(segment.index, copySegmentKindLabel(segment, c), segment.text.length),
          'tree',
        )
      } catch (error) {
        ctx.setError(messageOf(error))
      }
      return
    }
    if (text === '/export') {
      const c = ctx.copy()
      if (clients.workspace === undefined) {
        ctx.setError(ctx.tuiConfig.language === 'zh-CN' ? '未安装 workspace-ops 插件' : 'workspace-ops plugin is not installed')
        return
      }
      const choice = await dialogs.chooseOption(
        c.command.exportPromptTitle,
        [c.command.exportToFile, c.command.exportToClipboard],
        '/export',
      )
      if (choice === null) return
      try {
        const records = (await clients.loop.call('history', {})) as SessionRecord[]
        if (choice === c.command.exportToClipboard) {
          const formatted = (await clients.workspace.call('formatSession', { records })) as {
            content: string
            count: number
          }
          copyText(formatted.content, c)
          ctx.renderer.notify(
            c.command.exportClipboardCopied(formatted.count, formatted.content.length),
            'tree',
          )
          return
        }
        const exported = (await clients.workspace.call('exportSession', {
          args: '',
          records,
        })) as { written: boolean; target: string; count: number }
        if (exported.written) {
          ctx.renderer.notify(c.command.exported(exported.count, exported.target), 'tree')
        } else {
          ctx.set({ type: 'block.append', kind: 'system', text: c.command.exportExists(exported.target) })
        }
      } catch (error) {
        ctx.setError(messageOf(error))
      }
      return
    }
    if (text.startsWith('/')) {
      try {
        const output = await executeCommand(
          shared,
          text,
          dialogs.askApproval,
          dialogs.confirmDanger,
          ctx.copy(),
        )
        if (output === null) {
          if (ctx.active !== null) {
            ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.busy })
            return
          }
          await runner.sendTurnWithImages(text)
          return
        }
        if (text === '/copy' && output === ctx.copy().command.copied(shared.lastAnswer.trim().length)) {
          ctx.renderer.notify(output, 'tree')
        } else if (output.length > 0) {
          ctx.set({ type: 'block.append', kind: 'system', text: output })
        }
        ctx.set({ type: 'status', status: { mode: shared.mode, model: shared.modelName } })
      } catch (error) {
        ctx.setError(ctx.copy().view.failed(messageOf(error)))
      }
      return
    }
    if (ctx.active !== null) {
      try {
        const res = (await clients.loop.call('steer', { text })) as { readonly ok?: boolean }
        if (res.ok === true) {
          ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().approval.steerQueued(text) })
        } else {
          ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.busy })
        }
      } catch (error) {
        ctx.setError(ctx.copy().view.failed(messageOf(error)))
      }
      return
    }
    if (shared.planModeActive) shared.workflow.ensureName()
    await runner.sendTurnWithImages(text)
  }

  function currentSuggestions() {
    const limit = Math.max(0, (process.stdout.rows ?? 24) - 9)
    return limit > 0
      ? commandSuggestions(ctx.state.input, Number.POSITIVE_INFINITY, ctx.tuiConfig.language)
      : []
  }

  function chooseSuggestion(index: number): void {
    const list = currentSuggestions()
    const picked = list[clampSelect(index, list.length)]
    if (picked === undefined) return
    ctx.editor = { ...ctx.editor, text: picked.name, cursor: picked.name.length, historyIndex: -1, draft: null }
    ctx.set({ type: 'input', text: picked.name })
    ctx.set({ type: 'cursor', cursor: picked.name.length })
    ctx.set({ type: 'completion.index', index: 0 })
  }

  async function proceedToTrustCheckAsync(): Promise<void> {
    if (clients.workspace === undefined || isTrustedOnDisk(currentWorkspacePath())) {
      await continueStartup()
      return
    }
    let trusted = false
    try {
      const result = (await clients.workspace.call('isTrusted', { path: currentWorkspacePath() })) as {
        trusted?: boolean
      }
      trusted = result.trusted === true
    } catch {
      trusted = false
    }
    if (trusted) await continueStartup()
    else dialogs.showTrust()
  }

  function proceedToTrustCheck(): void {
    void proceedToTrustCheckAsync()
  }

  function handleListClick(hit: ListHit): void {
    if (hit.area === 'suggestion') {
      chooseSuggestion(hit.index)
      return
    }
    if (hit.area === 'modal' && ctx.storageOpen) {
      panels.chooseStorage(hit.index)
      return
    }
    if (hit.area === 'modal' && ctx.rewindOpen) {
      panels.chooseRewindTarget(hit.index)
      return
    }
    if (hit.area === 'modal' && ctx.rewindActionOpen) {
      const selected = REWIND_MODES[hit.index]
      if (selected !== undefined) void panels.executeRewind(selected)
      return
    }
    if (hit.area === 'modal' && ctx.providerOpen) {
      if (ctx.confirmingModelDelete !== null) return
      if (ctx.actionMenu !== null) pickers.chooseActionMenu(hit.index)
      else pickers.chooseProvider(hit.index)
      return
    }
    if (hit.area === 'modal' && ctx.sessionsOpen) {
      panels.chooseSession(hit.index)
      return
    }
    if (hit.area === 'modal' && ctx.statusOpen && hit.index < 3) {
      ctx.statusIndex = hit.index
      panels.statusModal()
      return
    }
    if (hit.area === 'modal' && ctx.settingsOpen) {
      ctx.settingsEdit = null
      ctx.settingsFocus = 'content'
      ctx.settingsIndex = clampSelect(hit.index, settingsPanel.settingsVisibleItems().length)
      void settingsPanel.activateSetting()
      return
    }
    const setup = ctx.state.setup
    if (hit.area !== 'setup' || setup === null) return
    if (setup.phase === 'language') {
      ctx.languageIndex = hit.index
      dialogs.confirmLanguage(() => {
        void dialogs.showPreferences()
      })
      return
    }
    if (setup.phase === 'preferences') {
      ctx.prefIndex = hit.index
      dialogs.togglePreference()
      return
    }
    if (setup.phase === 'trust') {
      ctx.trustIndex = hit.index
      dialogs.confirmTrust()
      return
    }
    if (setup.phase === 'provider') {
      ctx.setupPresetIndex = hit.index
      dialogs.choosePreset()
      return
    }
    if (setup.phase === 'credentials') dialogs.focusProviderField(hit.index)
  }

  function inputFocused(): boolean {
    if (ctx.settingsEdit !== null) return true
    if (ctx.state.setup !== null && ctx.state.setup.phase === 'credentials') return true
    if (ctx.askData !== null && ctx.askData.allowInput && ctx.askIndex === ctx.askData.options.length) {
      return true
    }
    return false
  }

  function hoverList(hit: ListHit): void {
    if (hit.index < 0) return
    if (hit.area === 'suggestion') {
      if (hit.index < currentSuggestions().length && ctx.state.completionIndex !== hit.index) {
        ctx.set({ type: 'completion.index', index: hit.index })
      }
      return
    }
    if (hit.area === 'ask') {
      if (ctx.askData !== null && hit.index < ctx.askData.options.length && ctx.askIndex !== hit.index) {
        ctx.askIndex = hit.index
        dialogs.syncAsk()
      }
      return
    }
    if (hit.area === 'setup') {
      const setup = ctx.state.setup
      if (setup === null) return
      if (setup.phase === 'language' && (hit.index === 0 || hit.index === 1)) {
        if (ctx.languageIndex !== hit.index) {
          ctx.languageIndex = hit.index
          ctx.previewLanguage(hit.index === 1 ? 'zh-CN' : 'en')
          ctx.set({ type: 'setup', setup: { ...setup, presetIndex: ctx.languageIndex } })
        }
        return
      }
      if (setup.phase === 'preferences' && hit.index < 3) {
        if (ctx.prefIndex !== hit.index) {
          ctx.prefIndex = hit.index
          dialogs.publishPreferences()
        }
        return
      }
      if (setup.phase === 'trust' && (hit.index === 0 || hit.index === 1)) {
        if (ctx.trustIndex !== hit.index) {
          ctx.trustIndex = hit.index
          ctx.set({ type: 'setup', setup: { ...setup, presetIndex: ctx.trustIndex } })
        }
        return
      }
      if (setup.phase === 'failed' && (hit.index === 0 || hit.index === 1)) {
        if (setup.presetIndex !== hit.index) {
          ctx.set({ type: 'setup', setup: { ...setup, presetIndex: hit.index } })
        }
        return
      }
      if (setup.phase === 'provider' && hit.index < ctx.setupPresets.length) {
        if (ctx.setupPresetIndex !== hit.index) {
          ctx.setupPresetIndex = hit.index
          dialogs.publishSetup()
        }
      }
      return
    }
    if (hit.area !== 'modal') return
    if (ctx.statusOpen) {
      if (hit.index < 3 && ctx.statusIndex !== hit.index) {
        ctx.statusIndex = hit.index
        panels.statusModal()
      }
      return
    }
    if (ctx.storageOpen) {
      if (hit.index < ctx.storageChoices.length && ctx.storageIndex !== hit.index) {
        ctx.storageIndex = hit.index
        panels.storageModal()
      }
      return
    }
    if (ctx.rewindOpen) {
      if (hit.index < ctx.rewindChoices.length && ctx.rewindIndex !== hit.index) {
        ctx.rewindIndex = hit.index
        panels.rewindModal()
      }
      return
    }
    if (ctx.rewindActionOpen) {
      if (hit.index < REWIND_MODES.length && ctx.rewindActionIndex !== hit.index) {
        ctx.rewindActionIndex = hit.index
        panels.rewindActionModal()
      }
      return
    }
    if (ctx.providerOpen) {
      if (ctx.confirmingModelDelete !== null) return
      if (ctx.actionMenu !== null) {
        if (hit.index < 2 && ctx.actionMenuIndex !== hit.index) {
          ctx.actionMenuIndex = hit.index
          pickers.actionMenuModal()
        }
        return
      }
      if (hit.index < (ctx.state.modal?.selectCount ?? 0) && ctx.providerIndex !== hit.index) {
        ctx.providerIndex = hit.index
        pickers.providerModal()
      }
      return
    }
    if (ctx.sessionsOpen) {
      if (hit.index < ctx.sessionChoices.length && ctx.sessionIndex !== hit.index) {
        ctx.sessionIndex = hit.index
        panels.sessionsModal()
      }
      return
    }
    if (ctx.settingsOpen) {
      if (hit.index < settingsPanel.settingsVisibleItems().length && ctx.settingsIndex !== hit.index) {
        ctx.settingsFocus = 'content'
        ctx.settingsIndex = hit.index
        settingsPanel.settingsModal()
      }
    }
  }

  function listHitActionable(hit: ListHit): boolean {
    if (hit.index < 0) return false
    if (hit.area === 'suggestion') return hit.index < currentSuggestions().length
    if (hit.area === 'ask') return ctx.askData !== null
    if (hit.area === 'setup') {
      const phase = ctx.state.setup?.phase
      return phase === 'language' || phase === 'preferences' || phase === 'trust' || phase === 'provider' || phase === 'failed'
    }
    if (hit.area !== 'modal') return false
    if (ctx.dangerApproval !== null) return hit.index === ctx.dangerApproval.lines.length
    if (ctx.storageOpen || ctx.rewindOpen || ctx.rewindActionOpen || ctx.providerOpen) return true
    if (ctx.sessionsOpen) return hit.index < ctx.sessionVisible.length
    if (ctx.statusOpen) return hit.index < 3
    if (ctx.settingsOpen) return hit.index < settingsPanel.settingsVisibleItems().length
    return false
  }

  function panelTabsActionable(): boolean {
    return (
      ctx.statusOpen ||
      ctx.pluginsOpen ||
      ctx.mcpOpen ||
      ctx.contextOpen ||
      ctx.settingsOpen ||
      (ctx.providerOpen && ctx.choosingModel && ctx.tuiConfig.hiddenModels === 'tabs')
    )
  }

  function hoverPointer(x: number, y: number): void {
    if (ctx.dangerApproval !== null) {
      if (ctx.renderer.hitAction(x, y)) {
        ctx.renderer.hover(x, y)
        return
      }
      const hit = ctx.renderer.hitList(x, y)
      if (hit !== null && listHitActionable(hit)) {
        ctx.renderer.hover(x, y)
        return
      }
      ctx.renderer.clearHover()
      return
    }
    if (ctx.askData !== null) {
      if (ctx.renderer.hitAction(x, y)) {
        ctx.renderer.hover(x, y)
        return
      }
      if (inputFocused()) {
        if (ctx.renderer.hitScrollbar(x, y) !== null) ctx.renderer.hover(x, y)
        else ctx.renderer.clearHover()
        return
      }
      const hit = ctx.renderer.hitList(x, y)
      if (hit === null || hit.area !== 'ask') {
        ctx.renderer.clearHover()
        return
      }
      hoverList(hit)
      ctx.renderer.hover(x, y)
      return
    }
    if (inputFocused()) {
      if (ctx.renderer.hitAction(x, y) || ctx.renderer.hitScrollbar(x, y) !== null) {
        ctx.renderer.hover(x, y)
      } else {
        ctx.renderer.clearHover()
      }
      return
    }
    if (ctx.usage.active) {
      const cell = ctx.renderer.hitCell(x, y)
      ctx.usage.hover(cell)
      if (cell !== null) {
        ctx.renderer.hover(x, y)
        return
      }
    }
    const listHit = ctx.renderer.hitList(x, y)
    if (listHit !== null) {
      if (!listHitActionable(listHit)) {
        ctx.renderer.clearHover()
        return
      }
      hoverList(listHit)
    } else if (ctx.renderer.hitTab(x, y) !== null && !panelTabsActionable()) {
      ctx.renderer.clearHover()
      return
    }
    ctx.renderer.hover(x, y)
  }

  function copySelection(): void {
    const text = ctx.renderer.selectedText()
    if (!text) return
    try {
      copyText(text, ctx.copy())
      ctx.renderer.selectionCopied()
    } catch (error) {
      ctx.setError(messageOf(error))
    }
  }

  function clickMessage(column: number, row: number): boolean {
    const contribution = ctx.renderer.hitComponent(column, row)
    if (contribution !== null && ctx.uiHub !== null) {
      void ctx.uiHub.invoke(contribution).catch((error: unknown) => ctx.setError(messageOf(error)))
      return true
    }
    const target = ctx.renderer.hit(column, row)
    if (target === 'bottom') {
      ctx.set({ type: 'scroll', scroll: 0 })
      return true
    }
    if (target !== null) {
      if (ctx.active !== null) ctx.renderer.notify(ctx.copy().view.switchWhileBusy, 'status')
      else if (target === 'model') pickers.openModels()
      else void ctx.selectStatusValue(target)
      return true
    }
    const link = ctx.renderer.hitLink(column, row)
    if (link !== null) {
      openExternal(link)
      return true
    }
    if (ctx.state.modal !== null || ctx.state.setup !== null || ctx.state.transcript) return false
    const card = ctx.renderer.hitCard(column, row)
    if (card === null) return false
    if (ctx.state.focusCard >= 0) ctx.set({ type: 'focus.card', index: -1 })
    ctx.set({ type: 'card.toggle', id: card })
    ctx.renderer.hover(column, row)
    return true
  }

  function handleKey(key: Key, forceCancel = false): void {
    if (key.type !== 'wheel') ctx.wheel.flush()
    if (key.type === 'ctrl-c' && ctx.renderer.selectedText()) {
      copySelection()
      return
    }
    if (key.type !== 'drag' && key.type !== 'release' && key.type !== 'move') {
      const dismiss = key.type === 'escape' && ctx.renderer.selectedText() !== ''
      ctx.renderer.clearSelection()
      if (dismiss) return
    }
    const binding = forceCancel
      ? ({ type: 'action', action: 'cancel' } as const)
      : resolveKeybinding(ctx.tuiConfig.bindings, key)
    const action = binding?.type === 'action' ? binding.action : null
    const cancel = action === 'cancel'

    if (action === 'none') return
    if (action === 'quit') {
      void requestShutdown()
      return
    }
    if (action === 'interrupt') {
      ctx.active?.abort()
      return
    }
    if (action === 'redraw') {
      ctx.renderer.redraw()
      return
    }
    if (key.type === 'drag') {
      if (ctx.scrollbarDrag === null) {
        ctx.renderer.dragSelection(key.x, key.y)
        return
      }
      const scroll = ctx.renderer.dragScrollbar(
        ctx.scrollbarDrag.target,
        key.y,
        ctx.scrollbarDrag.grabOffset,
      )
      if (scroll !== null) ctx.scrollTo(scroll)
      return
    }
    if (key.type === 'release') {
      if (ctx.scrollbarDrag !== null) {
        ctx.scrollbarDrag = null
        hoverPointer(key.x, key.y)
      } else {
        const result = ctx.renderer.endSelection(key.x, key.y)
        if (result === 'click') clickMessage(key.x, key.y)
        if (result === 'selected' && ctx.tuiConfig.copyOnSelect === 'on') copySelection()
      }
      return
    }
    if (key.type !== 'mouse' && key.type !== 'move') {
      ctx.scrollbarDrag = null
      ctx.renderer.clearHover()
    }
    if (key.type === 'mouse') {
      if (key.button !== 0) return
      ctx.scrollbarDrag = null
      ctx.renderer.clearHover()
    }
    if (key.type === 'move') {
      hoverPointer(key.x, key.y)
      return
    }
    if (ctx.dangerApproval !== null) {
      if (key.type === 'mouse') {
        if (ctx.renderer.hitAction(key.x, key.y)) {
          dialogs.finishDanger(false)
          return
        }
        const hit = ctx.renderer.hitList(key.x, key.y)
        if (hit !== null && listHitActionable(hit)) {
          dialogs.confirmDangerStep()
        }
        return
      }
      if (cancel) {
        dialogs.finishDanger(false)
        return
      }
      if (key.type === 'enter') dialogs.confirmDangerStep()
      return
    }
    if (ctx.askData !== null) {
      if (key.type === 'mouse') {
        if (ctx.renderer.hitAction(key.x, key.y)) {
          dialogs.handleAskKey({ type: 'escape' }, true)
          return
        }
        const hit = ctx.renderer.hitList(key.x, key.y)
        if (hit !== null && hit.area === 'ask') dialogs.handleAskHit(hit.index)
        return
      }
      dialogs.handleAskKey(key, forceCancel)
      return
    }
    if (key.type === 'mouse') {
      if (ctx.renderer.hitVoice(key.x, key.y)) {
        voice.toggle()
        return
      }
      const scrollbar = ctx.renderer.hitScrollbar(key.x, key.y)
      if (scrollbar !== null) {
        ctx.renderer.hover(key.x, key.y)
        if (scrollbar.kind === 'thumb') {
          ctx.scrollbarDrag = { target: scrollbar.target, grabOffset: scrollbar.grabOffset }
        } else {
          ctx.scrollTo(scrollbar.scroll)
        }
        return
      }
      const tab = ctx.renderer.hitTab(key.x, key.y)
      if (tab !== null && panels.selectPanelTab(tab)) return
      if (ctx.renderer.hitSearch(key.x, key.y)) {
        if (ctx.settingsOpen) {
          ctx.settingsFocus = 'search'
          settingsPanel.settingsModal()
          return
        }
        if (ctx.sessionsOpen) {
          ctx.sessionSearchActive = true
          panels.sessionsModal()
          return
        }
        if (ctx.statusOpen || ctx.pluginsOpen || ctx.mcpOpen || ctx.contextOpen) {
          if (ctx.infoFocus !== 'search') {
            ctx.infoFocusBeforeSearch = ctx.infoFocus === 'content' ? 'content' : 'tabs'
          }
          ctx.infoFocus = 'search'
          if (ctx.statusOpen) panels.statusModal()
          else if (ctx.pluginsOpen) panels.pluginsModal()
          else if (ctx.mcpOpen) panels.mcpModal()
          else panels.contextModal()
          return
        }
      }
      if (ctx.renderer.hitAction(key.x, key.y)) {
        handleKey({ type: 'escape' }, true)
        return
      }
      if (ctx.usage.active && ctx.usage.click(ctx.renderer.hitCell(key.x, key.y))) return
      const listHit = ctx.renderer.hitList(key.x, key.y)
      if (listHit !== null) {
        handleListClick(listHit)
        return
      }
      if (ctx.renderer.beginSelection(key.x, key.y)) return
      clickMessage(key.x, key.y)
      return
    }
    if (ctx.usage.active) {
      if (key.type === 'wheel') {
        const step = 3
        ctx.set({
          type: 'scroll',
          scroll:
            key.direction === 'up' ? ctx.state.scroll + step : Math.max(0, ctx.state.scroll - step),
        })
        return
      }
      if (cancel) ctx.usage.key({ type: 'escape' })
      else if (key.type !== 'escape' && key.type !== 'ctrl-c') ctx.usage.key(key)
      return
    }
    if (ctx.statusOpen) return panels.handleStatusKey(key, forceCancel)
    if (ctx.pluginsOpen) return panels.handlePluginsKey(key, forceCancel)
    if (ctx.mcpOpen) return panels.handleMcpKey(key, forceCancel)
    if (ctx.contextOpen) return panels.handleContextKey(key, forceCancel)
    if (ctx.storageOpen) return panels.handleStorageKey(key, forceCancel)
    if (ctx.rewindOpen) return panels.handleRewindKey(key, forceCancel)
    if (ctx.rewindActionOpen) return panels.handleRewindActionKey(key, forceCancel)
    if (ctx.providerOpen) return pickers.handleProviderKey(key, forceCancel)
    if (ctx.sessionsOpen) return panels.handleSessionsKey(key, forceCancel)
    if (ctx.settingsOpen) return settingsPanel.handleSettingsKey(key, forceCancel)

    if (key.type === 'wheel') {
      if (ctx.state.transcript || (ctx.state.mode === 'fullscreen' && !ctx.state.modal && !ctx.state.setup)) {
        ctx.wheel.move(
          key.direction,
          ctx.state.transcript ? ctx.state.transcriptScroll : ctx.state.scroll,
          ctx.renderer.scrollLimit(),
        )
      }
      return
    }
    if (ctx.state.transcript) {
      if (cancel || action === 'transcript') {
        ctx.set({ type: 'transcript', open: false })
        return
      }
      const page = Math.max(1, Math.floor(((process.stdout.rows ?? 24) - 3) / 2))
      if (key.type === 'up') ctx.set({ type: 'transcript.scroll', scroll: ctx.state.transcriptScroll + 1 })
      if (key.type === 'down') {
        ctx.set({ type: 'transcript.scroll', scroll: Math.max(0, ctx.state.transcriptScroll - 1) })
      }
      if (key.type === 'pageup') {
        ctx.set({ type: 'transcript.scroll', scroll: ctx.state.transcriptScroll + page })
      }
      if (key.type === 'pagedown') {
        ctx.set({ type: 'transcript.scroll', scroll: Math.max(0, ctx.state.transcriptScroll - page) })
      }
      if (key.type === 'ctrl-home') ctx.set({ type: 'transcript.scroll', scroll: 99999 })
      if (key.type === 'ctrl-end') ctx.set({ type: 'transcript.scroll', scroll: 0 })
      return
    }
    if (ctx.state.setup !== null) {
      if (ctx.state.setup.phase === 'language') {
        if (cancel) {
          ctx.shutdown()
          return
        }
        if (key.type === 'up' || key.type === 'down') {
          ctx.languageIndex = ctx.languageIndex === 0 ? 1 : 0
          ctx.previewLanguage(ctx.languageIndex === 1 ? 'zh-CN' : 'en')
          ctx.set({ type: 'setup', setup: { ...ctx.state.setup, presetIndex: ctx.languageIndex } })
          return
        }
        if (key.type === 'enter') {
          dialogs.confirmLanguage(() => {
            void dialogs.showPreferences()
          })
        }
        return
      }
      if (ctx.state.setup.phase === 'preferences') {
        if (cancel) {
          void dialogs.skipPreferences(proceedToTrustCheck)
          return
        }
        if (key.type === 'up') {
          ctx.prefIndex = Math.max(0, ctx.prefIndex - 1)
          dialogs.publishPreferences()
          return
        }
        if (key.type === 'down') {
          ctx.prefIndex = Math.min(2, ctx.prefIndex + 1)
          dialogs.publishPreferences()
          return
        }
        if (key.type === 'left' || key.type === 'right' || (key.type === 'text' && key.text === ' ')) {
          dialogs.togglePreference()
          return
        }
        if (key.type === 'enter') void dialogs.savePreferences(proceedToTrustCheck)
        return
      }
      if (ctx.state.setup.phase === 'trust') {
        if (cancel) ctx.shutdown()
        if (key.type === 'up' || key.type === 'down') {
          ctx.trustIndex = ctx.trustIndex === 0 ? 1 : 0
          ctx.set({ type: 'setup', setup: { ...ctx.state.setup, presetIndex: ctx.trustIndex } })
          return
        }
        if (key.type === 'enter') dialogs.confirmTrust()
        return
      }
      if (cancel) {
        dialogs.backSetup()
        return
      }
      if (key.type === 'escape' || key.type === 'ctrl-c') return
      if (ctx.state.setup.phase === 'provider') {
        if (key.type === 'up') {
          ctx.setupPresetIndex = Math.max(0, ctx.setupPresetIndex - 1)
          dialogs.publishSetup()
        }
        if (key.type === 'down') {
          ctx.setupPresetIndex = Math.min(ctx.setupPresets.length - 1, ctx.setupPresetIndex + 1)
          dialogs.publishSetup()
        }
        if (key.type === 'enter') dialogs.choosePreset()
        return
      }
      if (ctx.state.setup.phase === 'review' && key.type === 'enter') void dialogs.confirmProvider()
      if (ctx.state.setup.phase === 'credentials') dialogs.editProviderField(key)
      return
    }
    if (ctx.modalClose) {
      ctx.modalClose = false
      ctx.set({ type: 'modal', modal: null })
      return
    }
    if (ctx.approval !== null) {
      const resolve = ctx.approval
      ctx.approval = null
      const approved = key.type === 'text' && (key.text === 'y' || key.text === 'Y')
      ctx.set({ type: 'modal', modal: null })
      resolve(approved)
      return
    }
    if (cancel) {
      if (ctx.active !== null) {
        ctx.active.abort()
        return
      }
      if (ctx.state.focusCard >= 0) {
        ctx.set({ type: 'focus.card', index: -1 })
        return
      }
      if (ctx.editor.text.length > 0) {
        ctx.editor = createEditor(ctx.editor.history)
        ctx.set({ type: 'input', text: '' })
        ctx.set({ type: 'cursor', cursor: 0 })
        ctx.set({ type: 'completion.index', index: 0 })
        return
      }
      if (key.type === 'ctrl-c') void requestShutdown()
      return
    }

    const typingCommand =
      ctx.state.modal === null &&
      ctx.state.setup === null &&
      !ctx.settingsOpen &&
      !ctx.modalClose &&
      ctx.approval === null
    const suggestions = typingCommand ? currentSuggestions() : []
    if (suggestions.length > 0 && (key.type === 'up' || key.type === 'down')) {
      ctx.set({
        type: 'completion.index',
        index: moveSelect(
          ctx.state.completionIndex,
          key.type === 'up' ? -1 : 1,
          suggestions.length,
        ),
      })
      return
    }
    if (suggestions.length > 0 && key.type === 'enter') {
      chooseSuggestion(ctx.state.completionIndex)
      return
    }
    if (action === 'next-card' || action === 'previous-card') {
      const cards = ctx.state.messages
        .map((message, index) => ({ message, index }))
        .filter((entry) => blockBehaviorOf(entry.message).collapsible)
      if (cards.length > 0) {
        const current = cards.findIndex((entry) => entry.index === ctx.state.focusCard)
        const step = action === 'next-card' ? 1 : -1
        const next = (current + step + cards.length) % cards.length
        ctx.set({ type: 'focus.card', index: cards[next]?.index ?? -1 })
      }
      return
    }
    if (key.type === 'text' && ctx.state.focusCard >= 0) ctx.set({ type: 'focus.card', index: -1 })
    if (key.type === 'enter' && ctx.state.focusCard >= 0) {
      const focused = ctx.state.messages[ctx.state.focusCard]
      if (focused !== undefined && blockBehaviorOf(focused).collapsible) {
        ctx.set({ type: 'card.toggle', id: focused.id })
      }
      return
    }
    if (action === 'transcript') {
      ctx.set({ type: 'transcript', open: true })
      return
    }
    if (action === 'toggle-tools') {
      ctx.set({ type: 'expand.tools', expanded: !ctx.state.expandTools })
      return
    }
    if (action === 'toggle-tasks') {
      ctx.set({ type: 'tasks.toggle' })
      return
    }
    if (action === 'complete') {
      if (currentSuggestions().length > 0) {
        chooseSuggestion(ctx.state.completionIndex)
        return
      }
      const completed = completeCommand(ctx.state.input)
      if (completed !== null) {
        ctx.editor = { ...ctx.editor, text: completed, cursor: completed.length, historyIndex: -1, draft: null }
        ctx.set({ type: 'input', text: completed })
        ctx.set({ type: 'cursor', cursor: completed.length })
        ctx.set({ type: 'completion.index', index: 0 })
      }
      return
    }
    if (action === 'cycle-mode') {
      void ctx.cycleMode()
      return
    }
    if (binding?.type === 'command') {
      void submit(binding.command)
      return
    }
    if (
      ctx.state.mode === 'fullscreen' &&
      (key.type === 'pageup' ||
        key.type === 'pagedown' ||
        key.type === 'ctrl-home' ||
        key.type === 'ctrl-end')
    ) {
      const body = Math.max(1, (process.stdout.rows ?? 24) - 6)
      const page = Math.max(1, Math.floor(body / 2))
      if (key.type === 'pageup') ctx.set({ type: 'scroll', scroll: ctx.state.scroll + page })
      if (key.type === 'pagedown') ctx.set({ type: 'scroll', scroll: Math.max(0, ctx.state.scroll - page) })
      if (key.type === 'ctrl-home') ctx.set({ type: 'scroll', scroll: 99999 })
      if (key.type === 'ctrl-end') ctx.set({ type: 'scroll', scroll: 0 })
      return
    }

    if (key.type === 'up' || key.type === 'down') {
      const moved = ctx.renderer.moveInputCursor(ctx.state, key.type)
      if (moved !== null) {
        ctx.editor = { ...ctx.editor, cursor: moved }
        ctx.set({ type: 'cursor', cursor: moved })
        return
      }
    }

    const result = applyKey(ctx.editor, key)
    ctx.editor = result.editor
    ctx.set({ type: 'input', text: ctx.editor.text })
    ctx.set({ type: 'cursor', cursor: ctx.editor.cursor })
    ctx.set({ type: 'completion.index', index: 0 })
    if (result.submit !== undefined) void submit(result.submit)
  }

  function isTrustedOnDisk(directory: string): boolean {
    const file = process.env['XATION_TRUST_FILE'] ?? path.join(xationHome(), 'trust.json')
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
        directories?: Record<string, unknown>
      }
      if (parsed.directories === null || typeof parsed.directories !== 'object') return false
      const resolved = path.resolve(directory)
      const lookupKey = process.platform === 'win32' ? resolved.toLowerCase() : resolved
      const record = parsed.directories[lookupKey]
      return record === true || (typeof record === 'object' && record !== null)
    } catch {
      // 信任文件缺失或不可读时交由工作区信任弹窗确认
      return false
    }
  }

  async function shouldShowLanguageFirst(): Promise<boolean> {
    if (clients.setup === undefined) return false
    if ((ctx.settingsValues['ui.language'] ?? '').trim().length > 0) return false
    try {
      const prefs = (await clients.setup.call('preferences', {})) as { completed?: boolean }
      return prefs.completed !== true
    } catch {
      // 老版本引导没有 preferences 接口时跳过语言首屏
      return false
    }
  }

  async function continueStartup(): Promise<void> {
    let openedProviderSetup = false
    if (clients.setup !== undefined) {
      if (ctx.state.setup === null) {
        try {
          const prefs = (await clients.setup.call('preferences', {})) as { completed?: boolean }
          if (prefs.completed !== true) {
            await dialogs.showPreferences()
          }
        } catch {
          // 老版本引导没有 preferences 接口时继续正常启动
        }
      }

      if (ctx.state.setup === null) {
        try {
          if (
            !shared.modelState.pinned &&
            shared.needsSetupHint &&
            (await clients.setup.call('needsSetup', {})) === true
          ) {
            if (!shared.modelName) await ensureModelState(shared)
            if (!shared.modelName && shared.modelState.groups.length > 0) pickers.openModels()
            else if (!shared.modelName || !shared.modelState.active.baseUrl) {
              await dialogs.beginSetup()
              openedProviderSetup = true
            }
          }
        } catch {
          // 引导状态读不到时直接进入界面，用户可以随时敲 /setup
        }
      }
    }

    if (
      !openedProviderSetup &&
      ctx.state.setup === null &&
      !ctx.providerOpen &&
      (ctx.settingsValues['session.defaultStorage'] ?? '').trim().length === 0
    ) {
      await panels.maybeAskInitialStorage()
    }

    if ((process.env['XATION_RESUME'] ?? '').length > 0) {
      try {
        const info = (await clients.loop.call('sessionInfo', {})) as {
          id?: string
          messages?: number
        }
        if ((info.messages ?? 0) > 0 && (info.id ?? '').length > 0) {
          panels.showStoredRecap(info.id ?? '')
        }
      } catch {
        // 启动时续接失败不阻塞界面；用户仍可以用 /sessions 或 /resume
      }
    }

    const planStateFile = path.join(
      process.env['XATION_PLAN_DIR'] ?? path.join(xationHome(), 'plans'),
      'state.json',
    )
    if (clients.workspace !== undefined && fs.existsSync(planStateFile)) {
      try {
        const stateRes = (await clients.workspace.call('planStateLoad', {})) as {
          state: { name: string; status: string } | null
        }
        const saved = stateRes.state
        if (saved !== null) {
          const readRes = (await clients.workspace.call('planRead', {
            name: saved.name,
            language: ctx.tuiConfig.language,
          })) as { content: string | null }
          if (readRes.content !== null) {
            if (saved.status !== 'done') {
              ctx.set({
                type: 'block.append', kind: 'system',
                text: workflowCopy(ctx.tuiConfig.language).activeOnStartup(saved.name),
              })
            }
          } else {
            await clients.workspace.call('planStateClear', {})
          }
        }
      } catch {
        // 工作区计划状态不可读时不阻塞界面启动
      }
    }
    // 所有引导判断完成后再绘制首帧，避免正式聊天界面先闪一下再被引导覆盖。
    ctx.renderer.render(ctx.state)
  }

  ctx.hooks.continueStartup = continueStartup

  process.stdout.on('resize', () => {
    ctx.wheel.close()
    ctx.renderer.render(ctx.state)
  })
  process.stdin.setRawMode(true)
  process.stdin.resume()

  function consumeKeyInput(final: boolean): void {
    if (ctx.keyFlushTimer !== null) {
      clearTimeout(ctx.keyFlushTimer)
      ctx.keyFlushTimer = null
    }
    const parsed = parseKeyChunk(ctx.pendingKeyInput, final)
    ctx.pendingKeyInput = parsed.pending
    for (const key of parsed.keys) handleKey(key)
    if (ctx.pendingKeyInput.length > 0) {
      ctx.keyFlushTimer = setTimeout(() => {
        ctx.keyFlushTimer = null
        consumeKeyInput(true)
      }, KEY_SEQUENCE_FLUSH_MS)
    }
  }

  process.stdin.on('data', (chunk: Buffer) => {
    ctx.pendingKeyInput += chunk.toString('utf8')
    consumeKeyInput(false)
  })

  void (async () => {
    const askLanguage = await shouldShowLanguageFirst()
    if (askLanguage) {
      dialogs.showLanguage()
      return
    }
    await proceedToTrustCheckAsync()
  })()
}
