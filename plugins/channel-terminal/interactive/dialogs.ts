import {
  applyKey,
  createEditor,
  createInlineInput,
  inlineInputKey,
  moveSelect,
} from '../../../tui/src/index.ts'
import type { Key, ViewModal, ViewSetup } from '../../../tui/src/index.ts'
import {
  approvalPrompt,
  permanentAllowConfirmLabel,
  permanentAllowLabel,
  permanentRulePattern,
} from '../approval.ts'
import type { ApprovalRequest } from '../approval.ts'
import { messageOf } from '../message.ts'
import { DEFAULT_MODEL_PROTOCOL, normalizeModelProtocol, sameProvider, validEndpoint } from '../model-view.ts'
import type { ModelRegistryState, ProviderGroup } from '../model-view.ts'
import { applyModelState, currentWorkspacePath, ensureModelState } from '../shared.ts'
import type { Preset } from '../shared.ts'
import type { InteractiveContext } from './context.ts'

export function createDialogs(ctx: InteractiveContext) {
  const { shared } = ctx
  const { clients } = shared

  function askApproval(reason: string, modal: ViewModal): Promise<boolean> {
    ctx.set({ type: 'scroll', scroll: 0 })
    ctx.set({
      type: 'modal',
      modal: {
        ...modal,
        lines: [...modal.lines, '', ctx.copy().common.pressY(reason)],
        pinned: 1,
        reserve: 1,
        dismissible: true,
      },
    })
    return new Promise((resolve) => {
      ctx.approval = resolve
    })
  }

  function syncAsk(): void {
    if (ctx.askData === null) return
    ctx.set({
      type: 'ask',
      ask: {
        question: ctx.askData.question,
        options: ctx.askData.options,
        allowInput: ctx.askData.allowInput,
        secret: ctx.askData.secret,
        value: ctx.askEditor.value,
        cursor: ctx.askEditor.cursor,
        index: ctx.askIndex,
        ...(ctx.askData.keepInput ? { keepInput: true } : {}),
      },
    })
  }

  const ALWAYS_CONFIRM_TIMEOUT_MS = 4000
  let pendingAlways: {
    readonly request: ApprovalRequest
    readonly baseOptions: readonly string[]
    readonly optionIndex: number
    armed: boolean
    timer: ReturnType<typeof setTimeout> | null
  } | null = null

  function resetPendingAlways(): void {
    if (pendingAlways?.timer != null) {
      clearTimeout(pendingAlways.timer)
      pendingAlways.timer = null
    }
    pendingAlways = null
  }

  function closeAsk(): void {
    resetPendingAlways()
    ctx.askData = null
    ctx.askEditor = createInlineInput()
    ctx.askIndex = 0
    ctx.set({ type: 'ask', ask: null })
  }

  function submitAsk(value: string): void {
    const data = ctx.askData
    if (data !== null) {
      const optionIndex = data.options.indexOf(value)
      const canonical =
        data.values !== undefined && optionIndex >= 0
          ? data.values[optionIndex] ?? value
          : value
      if (canonical === 'allow-always' && pendingAlways !== null) {
        if (!pendingAlways.armed) {
          pendingAlways.armed = true
          const confirmLabel = permanentAllowConfirmLabel(ctx.tuiConfig.language)
          const updated = [...pendingAlways.baseOptions]
          updated[pendingAlways.optionIndex] = confirmLabel
          ctx.askData = { ...data, options: updated }
          syncAsk()
          if (pendingAlways.timer !== null) clearTimeout(pendingAlways.timer)
          pendingAlways.timer = setTimeout(() => {
            if (pendingAlways === null || ctx.askData === null) return
            const reverted = [...pendingAlways.baseOptions]
            reverted[pendingAlways.optionIndex] = permanentAllowLabel(
              pendingAlways.request,
              ctx.tuiConfig.language,
            )
            pendingAlways.armed = false
            pendingAlways.timer = null
            ctx.askData = { ...ctx.askData, options: reverted }
            syncAsk()
          }, ALWAYS_CONFIRM_TIMEOUT_MS)
          return
        }
        const request = pendingAlways.request
        const pattern = permanentRulePattern(request)
        resetPendingAlways()
        const local = ctx.localAskResolve
        ctx.localAskResolve = null
        closeAsk()
        if (local !== null) {
          local('allow')
          return
        }
        void clients.policy
          .call('addPermissionRule', { scope: 'global', bucket: 'allow', pattern })
          .catch((error: unknown) => {
            ctx.setError(messageOf(error))
          })
          .finally(() => {
            void clients.loop.call('answer', { id: data.id, value: 'allow' })
          })
        return
      }
    }

    const local = ctx.localAskResolve
    ctx.localAskResolve = null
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
      if (canonical === 'change') {
        const promptLabel =
          ctx.tuiConfig.language === 'zh-CN'
            ? '你想修改哪里？'
            : 'What would you like to change?'
        void promptText(promptLabel).then((feedback) => {
          const trimmed = feedback?.trim() ?? ''
          void clients.loop.call('answer', { id: data.id, value: trimmed.length > 0 ? trimmed : 'deny' })
        })
        return
      }
      void clients.loop.call('answer', { id: data.id, value: canonical })
    }
  }

  function cancelAsk(): void {
    const local = ctx.localAskResolve
    ctx.localAskResolve = null
    const data = ctx.askData
    closeAsk()
    if (local !== null) {
      local(null)
      return
    }
    if (data !== null) {
      void clients.loop.call('answer', { id: data.id, value: ctx.copy().ask.cancelled })
    }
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
    ctx.askData = {
      id: ask.id,
      question: ask.question,
      options: ask.options,
      ...(ask.values === undefined ? {} : { values: ask.values }),
      allowInput: ask.allowInput,
      secret: ask.secret === true,
      keepInput: ask.keepInput === true,
    }
    const initial = ask.initial ?? ''
    ctx.askEditor = createInlineInput(initial, initial.length, ask.secret === true)
    ctx.askIndex = 0
    syncAsk()
  }

  function openApproval(request: ApprovalRequest): void {
    resetPendingAlways()
    const view = ctx.state
    const prompt = approvalPrompt(request, ctx.tuiConfig.language, {
      cwd: view.cwd,
      mode: view.status.mode,
      model: view.status.model,
      effort: view.effort,
      contextPct: view.contextPct,
      sessionTokens: view.sessionTokens,
      currentTui: ctx.tuiConfig as unknown as Readonly<Record<string, unknown>>,
      currentSettings: ctx.settingsValues,
    })
    const alwaysIdx = prompt.values.indexOf('allow-always')
    if (alwaysIdx >= 0) {
      pendingAlways = {
        request,
        baseOptions: prompt.options,
        optionIndex: alwaysIdx,
        armed: false,
        timer: null,
      }
    }
    openAsk({
      id: request.id,
      question: prompt.question,
      options: prompt.options,
      values: prompt.values,
      allowInput: true,
    })
  }

  function promptText(question: string, initial = '', secret = false): Promise<string | null> {
    return new Promise((resolve) => {
      ctx.localAskResolve = resolve
      openAsk({ id: '', question, options: [], allowInput: true, secret, initial })
    })
  }

  function chooseOption(
    question: string,
    options: readonly string[],
    command = '',
  ): Promise<string | null> {
    if (command.length > 0) {
      ctx.editor = { ...ctx.editor, text: command, cursor: command.length, historyIndex: -1, draft: null }
      ctx.set({ type: 'input', text: command })
      ctx.set({ type: 'cursor', cursor: command.length })
    }
    return new Promise((resolve) => {
      ctx.localAskResolve = (value) => {
        if (!command) {
          resolve(value)
          return
        }
        ctx.editor = createEditor(ctx.editor.history)
        ctx.set({ type: 'input', text: '' })
        ctx.set({ type: 'cursor', cursor: 0 })
        resolve(value)
      }
      openAsk({ id: '', question, options, allowInput: false, keepInput: true })
    })
  }

  function handleAskHit(index: number): void {
    if (ctx.askData === null) return
    if (index < ctx.askData.options.length) {
      submitAsk(ctx.askData.options[index] ?? '')
      return
    }
    ctx.askIndex = ctx.askData.options.length
    syncAsk()
  }

  function handleAskKey(key: Key, forceCancel = false): void {
    if (ctx.askData === null) return
    if (ctx.cancels(key, forceCancel)) {
      const agentAsk = ctx.localAskResolve === null
      cancelAsk()
      if (agentAsk) ctx.active?.abort()
      return
    }
    if (key.type === 'escape' || key.type === 'ctrl-c') return

    const total = ctx.askData.options.length + (ctx.askData.allowInput ? 1 : 0)
    if (key.type === 'up' || key.type === 'down') {
      ctx.askIndex = moveSelect(ctx.askIndex, key.type === 'up' ? -1 : 1, total)
      syncAsk()
      return
    }

    if (key.type === 'enter') {
      if (ctx.askData.allowInput && ctx.askIndex === ctx.askData.options.length) {
        const value = ctx.askEditor.value.trim()
        if (value.length > 0) submitAsk(value)
        return
      }
      const option = ctx.askData.options[ctx.askIndex]
      if (option !== undefined) submitAsk(option)
      return
    }

    const inputFocused = ctx.askData.allowInput && ctx.askIndex === ctx.askData.options.length
    if (!inputFocused && key.type === 'text' && ctx.askData.allowInput) {
      ctx.askIndex = ctx.askData.options.length
    }

    if (ctx.askData.allowInput && ctx.askIndex === ctx.askData.options.length) {
      const result = inlineInputKey(ctx.askEditor, key)
      if (result.cancel === true) {
        cancelAsk()
        return
      }
      if (result.submit !== undefined) {
        if (result.submit.length > 0) submitAsk(result.submit)
        return
      }
      ctx.askEditor = result.input
      syncAsk()
    }
  }

  function dangerModal(): void {
    if (ctx.dangerApproval === null) return
    const index = ctx.dangerApproval.lines.length
    const remaining = Math.max(0, 3 - ctx.dangerApproval.presses)
    const lines = [
      ...ctx.dangerApproval.lines,
      ctx.copy().common.dangerConfirm(remaining, ctx.dangerApproval.action),
    ]
    ctx.set({
      type: 'modal',
      modal: {
        title: ctx.dangerApproval.title,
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
    const pending = ctx.dangerApproval
    ctx.dangerApproval = null
    ctx.set({ type: 'modal', modal: null })
    pending?.resolve(approved)
  }

  function confirmDangerStep(): void {
    if (ctx.dangerApproval === null) return
    ctx.dangerApproval.presses += 1
    if (ctx.dangerApproval.presses >= 3) finishDanger(true)
    else dangerModal()
  }

  function confirmDanger(
    title: string,
    lines: readonly string[],
    action: string,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      ctx.dangerApproval = { title, lines, action, resolve, presses: 0 }
      dangerModal()
    })
  }

  function showLanguage(): void {
    const language = ctx.languageIndex === 1 ? 'zh-CN' : 'en'
    ctx.previewLanguage(language)
    ctx.set({
      type: 'setup',
      setup: {
        phase: 'language',
        presets: [
          { id: 'en', label: 'English' },
          { id: 'zh-CN', label: '简体中文' },
        ],
        presetIndex: ctx.languageIndex,
        fields: [],
        fieldIndex: 0,
        message: null,
      },
    })
  }

  function confirmLanguage(after: () => void): void {
    const language = ctx.languageIndex === 1 ? 'zh-CN' : 'en'
    ctx.applyTuiConfig({ language })
    ctx.settingsValues['ui.language'] = language
    void clients.settings
      .call('set', { key: 'ui.language', value: language })
      .catch(() => {
        // 语言已写入 tui.json，settings 写入失败不阻塞引导继续
      })
    after()
  }

  function preferencesFields() {
    const zh = ctx.tuiConfig.language === 'zh-CN'
    return [
      {
        key: 'updateCheck',
        label: zh ? '检查更新' : 'Update check',
        value: ctx.prefDraft.updateCheck
          ? zh
            ? '开启 (默认)'
            : 'On (default)'
          : zh
            ? '关闭'
            : 'Off',
        secret: false,
      },
      {
        key: 'sessionStorage',
        label: zh ? '默认会话存储' : 'Default session storage',
        value:
          ctx.prefDraft.sessionStorage === 'tree'
            ? zh
              ? '树形 (tree)'
              : 'Tree'
            : zh
              ? '线性 (jsonl，默认)'
              : 'Linear (jsonl, default)',
        secret: false,
      },
      {
        key: 'jobsOnClose',
        label: zh ? '关终端时后台任务' : 'Jobs when terminal closes',
        value:
          ctx.prefDraft.jobsOnClose === 'keep'
            ? zh
              ? '保留后台运行'
              : 'Keep running'
            : zh
              ? '全部停止 (默认)'
              : 'Stop all (default)',
        secret: false,
      },
    ]
  }

  function publishPreferences(): void {
    ctx.set({
      type: 'setup',
      setup: {
        phase: 'preferences',
        presets: [],
        presetIndex: 0,
        fields: preferencesFields(),
        fieldIndex: ctx.prefIndex,
        message: null,
      },
    })
  }

  async function showPreferences(): Promise<void> {
    if (clients.setup === undefined) {
      ctx.prefIndex = 0
      publishPreferences()
      return
    }
    try {
      const saved = (await clients.setup.call('preferences', {})) as {
        updateCheck?: boolean
        sessionStorage?: 'jsonl' | 'tree'
        jobsOnClose?: 'stop' | 'keep'
      }
      ctx.prefDraft = {
        updateCheck: typeof saved.updateCheck === 'boolean' ? saved.updateCheck : true,
        sessionStorage: saved.sessionStorage === 'tree' ? 'tree' : 'jsonl',
        jobsOnClose: saved.jobsOnClose === 'keep' ? 'keep' : 'stop',
      }
    } catch {
      // 老版本引导没有 preferences 接口时保留默认值
    }
    ctx.prefIndex = 0
    publishPreferences()
  }

  function togglePreference(): void {
    if (ctx.prefIndex === 0) ctx.prefDraft.updateCheck = !ctx.prefDraft.updateCheck
    else if (ctx.prefIndex === 1) {
      ctx.prefDraft.sessionStorage = ctx.prefDraft.sessionStorage === 'jsonl' ? 'tree' : 'jsonl'
    } else if (ctx.prefIndex === 2) {
      ctx.prefDraft.jobsOnClose = ctx.prefDraft.jobsOnClose === 'stop' ? 'keep' : 'stop'
    }
    publishPreferences()
  }

  async function savePreferences(after?: () => void): Promise<void> {
    if (clients.setup !== undefined) {
      try {
        await clients.setup.call('savePreferences', {
          language: ctx.tuiConfig.language,
          updateCheck: ctx.prefDraft.updateCheck,
          sessionStorage: ctx.prefDraft.sessionStorage,
          jobsOnClose: ctx.prefDraft.jobsOnClose,
        })
      } catch (error) {
        ctx.setError(messageOf(error))
      }
    }
    ctx.settingsValues['session.defaultStorage'] = ctx.prefDraft.sessionStorage
    ctx.settingsValues['jobs.onClose'] = ctx.prefDraft.jobsOnClose
    ctx.set({ type: 'setup', setup: null })
    after?.()
  }

  async function skipPreferences(after?: () => void): Promise<void> {
    if (clients.setup !== undefined) {
      try {
        await clients.setup.call('savePreferences', {
          language: ctx.tuiConfig.language,
          updateCheck: true,
          sessionStorage: 'jsonl',
          jobsOnClose: 'stop',
        })
      } catch {
        // 跳过引导时保存默认偏好失败不阻塞进入界面
      }
    }
    ctx.settingsValues['session.defaultStorage'] = 'jsonl'
    ctx.settingsValues['jobs.onClose'] = 'stop'
    ctx.set({ type: 'setup', setup: null })
    after?.()
  }

  function showTrust(): void {
    ctx.set({
      type: 'setup',
      setup: {
        phase: 'trust',
        presets: [],
        presetIndex: ctx.trustIndex,
        fields: [],
        fieldIndex: 0,
        message: currentWorkspacePath(),
      },
    })
  }

  function confirmTrust(): void {
    if (ctx.trustIndex !== 0) {
      ctx.shutdown()
      return
    }
    if (clients.workspace === undefined) {
      ctx.set({ type: 'setup', setup: null })
      void ctx.hooks.continueStartup()
      return
    }
    void clients.workspace
      .call('trust', { path: currentWorkspacePath() })
      .then(() => {
        ctx.set({ type: 'setup', setup: null })
        return ctx.hooks.continueStartup()
      })
      .catch((error: unknown) => {
        ctx.setError(messageOf(error))
      })
  }

  function setupView(): ViewSetup {
    return {
      phase: ctx.setupPhase,
      ...(ctx.editingProvider ? { editingProvider: ctx.editingProvider.name } : {}),
      presets: ctx.setupPresets.map((preset) => ({ id: preset.id, label: preset.label })),
      presetIndex: ctx.setupPresetIndex,
      fields: ctx.setupFieldsMeta.map((field) => ({
        key: field.key,
        label: field.label,
        value: ctx.setupValues[field.key] ?? '',
        secret: field.secret === true,
      })),
      fieldIndex: ctx.setupFieldIndex,
      message: ctx.setupMessage,
    }
  }

  function publishSetup(): void {
    ctx.set({ type: 'setup', setup: setupView() })
  }

  function loadSetupField(): void {
    const field = ctx.setupFieldsMeta[ctx.setupFieldIndex]
    const value = field === undefined ? '' : ctx.setupValues[field.key] ?? ''
    ctx.editor = { ...createEditor(), text: value, cursor: value.length }
    ctx.set({ type: 'input', text: value })
    ctx.set({ type: 'cursor', cursor: value.length })
  }

  function resetProviderEditor(): void {
    ctx.editor = createEditor(ctx.editor.history)
    ctx.set({ type: 'input', text: '' })
    ctx.set({ type: 'cursor', cursor: 0 })
  }

  function protocolChoices(): readonly string[] {
    return shared.modelState.availableProtocols.length > 0
      ? shared.modelState.availableProtocols
      : ['auto', 'chat-completions', 'responses']
  }

  async function beginSetup(retryAfter: string | null = null): Promise<void> {
    ctx.retryText = retryAfter
    await ensureModelState(shared)
    if (clients.setup === undefined) {
      ctx.setupPresets = [{ id: 'custom', label: ctx.copy().setup.custom, baseUrl: '', model: '' }]
    } else {
      try {
        const presets = (await clients.setup.call('presets', {
          language: ctx.tuiConfig.language,
        })) as Preset[]
        ctx.setupPresets =
          Array.isArray(presets) && presets.length > 0
            ? presets
            : [{ id: 'custom', label: ctx.copy().setup.custom, baseUrl: '', model: '' }]
      } catch {
        // 老版本引导没有预设；退回自定义输入
        ctx.setupPresets = [{ id: 'custom', label: ctx.copy().setup.custom, baseUrl: '', model: '' }]
      }
    }
    ctx.setupPresetIndex = 0
    ctx.setupPhase = 'provider'
    ctx.setupMessage = null
    resetProviderEditor()
    publishSetup()
  }

  function exitProviderForm(): void {
    ctx.discovery?.abort()
    ctx.discovery = null
    ctx.pendingProvider = null
    ctx.editingProvider = null
    ctx.setupValues = {}
    resetProviderEditor()
    ctx.set({ type: 'setup', setup: null })
  }

  function backSetup(): void {
    if (ctx.savingProvider) return
    if (ctx.setupPhase === 'testing' || ctx.setupPhase === 'review') {
      ctx.discovery?.abort()
      ctx.discovery = null
      ctx.pendingProvider = null
      ctx.setupPhase = 'credentials'
      ctx.setupMessage = null
      publishSetup()
      loadSetupField()
      return
    }
    if (ctx.setupPhase === 'credentials' && ctx.fromPresets) {
      resetProviderEditor()
      ctx.setupValues = {}
      ctx.setupPhase = 'provider'
      ctx.setupMessage = null
      publishSetup()
      return
    }
    ctx.retryText = null
    ctx.retryImages = []
    exitProviderForm()
  }

  function openProviderForm(
    name: string,
    url: string,
    key: string,
    protocol?: string,
    presets = false,
    original: ProviderGroup | null = null,
  ): void {
    ctx.fromPresets = presets
    ctx.editingProvider = original
    const labels = ctx.copy().picker
    ctx.setupFieldsMeta = [
      { key: 'name', label: labels.providerName },
      { key: 'url', label: labels.apiAddress },
      { key: 'key', label: labels.apiKey, secret: true },
      { key: 'protocol', label: labels.protocol },
    ]
    ctx.originalEndpoint = url.replace(/\/+$/, '')
    const choices = protocolChoices()
    const resolved =
      normalizeModelProtocol(protocol) ??
      (choices.includes(DEFAULT_MODEL_PROTOCOL)
        ? DEFAULT_MODEL_PROTOCOL
        : (choices[0] ?? DEFAULT_MODEL_PROTOCOL))
    ctx.setupProtocol = resolved
    ctx.setupValues = { name, url, key, protocol: resolved }
    ctx.setupFieldIndex = name ? (url ? 2 : 1) : 0
    ctx.setupPhase = 'credentials'
    ctx.setupMessage = null
    publishSetup()
    loadSetupField()
  }

  function choosePreset(): void {
    const preset = ctx.setupPresets[ctx.setupPresetIndex]
    openProviderForm(
      preset && preset.id !== 'custom' ? preset.label : '',
      preset?.baseUrl ?? '',
      '',
      preset?.protocol,
      true,
    )
  }

  function focusProviderField(index: number): void {
    ctx.setupFieldIndex = index
    resetProviderEditor()
    publishSetup()
    loadSetupField()
  }

  async function previewProvider(): Promise<void> {
    const baseUrl = (ctx.setupValues['url'] ?? '').trim().replace(/\/+$/, '')
    const name = (ctx.setupValues['name'] ?? '').trim()
    const apiKey = (ctx.setupValues['key'] ?? '').trim()
    const choices = protocolChoices()
    const rawProtocol = (ctx.setupValues['protocol'] ?? ctx.setupProtocol).trim()
    const protocol = normalizeModelProtocol(rawProtocol)
    if (!name || !validEndpoint(baseUrl)) {
      ctx.setupMessage = !name
        ? ctx.copy().setup.fieldRequired(ctx.copy().picker.providerName)
        : ctx.copy().picker.invalidAddress
      focusProviderField(!name ? 0 : 1)
      return
    }
    if (protocol === null || !choices.includes(protocol)) {
      ctx.setupMessage = ctx.copy().command.protocolUnknown(rawProtocol, choices)
      focusProviderField(3)
      return
    }
    ctx.setupProtocol = protocol
    await ensureModelState(shared)
    if (
      shared.modelState.groups.some(
        (group) =>
          sameProvider(group, { name, baseUrl }) &&
          (!ctx.editingProvider || !sameProvider(group, ctx.editingProvider)),
      )
    ) {
      ctx.setupMessage = ctx.copy().picker.duplicateProvider
      focusProviderField(0)
      return
    }
    if (clients.modelProfiles === undefined) {
      ctx.setupMessage = ctx.copy().command.modelNotConfigured
      publishSetup()
      return
    }
    const controller = new AbortController()
    ctx.discovery = controller
    ctx.setupPhase = 'testing'
    ctx.setupMessage = null
    resetProviderEditor()
    publishSetup()
    try {
      const found = (await clients.modelProfiles.call(
        'discover',
        { baseUrl, apiKey, protocol },
        { signal: controller.signal },
      )) as string[]
      if (controller.signal.aborted) return
      ctx.pendingProvider = { name, baseUrl, apiKey, protocol, models: found }
      ctx.setupPhase = 'review'
      ctx.setupMessage = found.length
        ? `${ctx.copy().picker.preview(found.length)}\n${found.slice(0, 12).join(' · ')}`
        : ctx.copy().picker.emptyPreview
      publishSetup()
    } catch (error) {
      if (!controller.signal.aborted) {
        backSetup()
        ctx.setError(messageOf(error))
      }
    } finally {
      if (ctx.discovery === controller) ctx.discovery = null
    }
  }

  function editProviderField(key: Key): void {
    if (key.type === 'up' || key.type === 'down' || (key.type === 'ctrl' && key.key === 'i')) {
      focusProviderField(
        moveSelect(ctx.setupFieldIndex, key.type === 'up' ? -1 : 1, ctx.setupFieldsMeta.length),
      )
      return
    }
    if (key.type === 'enter') {
      void previewProvider()
      return
    }
    const field = ctx.setupFieldsMeta[ctx.setupFieldIndex]
    if (!field) return
    if (
      field.key === 'protocol' &&
      (key.type === 'left' || key.type === 'right' || (key.type === 'text' && key.text === ' '))
    ) {
      const choices = protocolChoices()
      const current = ctx.setupValues['protocol'] ?? ctx.setupProtocol
      const currentIndex = Math.max(0, choices.indexOf(current))
      const next = choices[moveSelect(currentIndex, key.type === 'left' ? -1 : 1, choices.length)] ?? DEFAULT_MODEL_PROTOCOL
      ctx.setupValues['protocol'] = next
      ctx.setupProtocol = next
      ctx.editor = { ...createEditor(), text: next, cursor: next.length }
      ctx.set({ type: 'input', text: next })
      ctx.set({ type: 'cursor', cursor: next.length })
      publishSetup()
      return
    }
    if (key.type === 'text' && /\p{Cc}/u.test(key.text)) return
    ctx.editor =
      key.type === 'ctrl' && key.key === 'u' ? createEditor() : applyKey(ctx.editor, key).editor
    if (
      field.key === 'url' &&
      ctx.originalEndpoint &&
      ctx.editor.text.replace(/\/+$/, '') !== ctx.originalEndpoint
    ) {
      ctx.setupValues['key'] = ''
      ctx.originalEndpoint = ''
    }
    ctx.setupValues[field.key] = ctx.editor.text
    if (field.key === 'protocol') {
      const parsed = normalizeModelProtocol(ctx.editor.text)
      if (parsed !== null) ctx.setupProtocol = parsed
    }
    ctx.set({ type: 'input', text: ctx.editor.text })
    ctx.set({ type: 'cursor', cursor: ctx.editor.cursor })
  }

  async function confirmProvider(): Promise<void> {
    const pending = ctx.pendingProvider
    if (!pending || ctx.savingProvider) return
    if (clients.modelProfiles === undefined) {
      ctx.setupMessage = ctx.copy().command.modelNotConfigured
      publishSetup()
      return
    }
    ctx.savingProvider = true
    try {
      const original = ctx.editingProvider
      let next = (
        original
          ? await clients.modelProfiles.call('reviseProvider', {
              original: { name: original.name, baseUrl: original.baseUrl },
              updated: pending,
              language: ctx.tuiConfig.language,
            })
          : await clients.modelProfiles.call('saveProvider', pending)
      ) as ModelRegistryState
      if (
        next.active.baseUrl.length > 0 &&
        next.active.model.length > 0 &&
        sameProvider({ name: next.active.provider, baseUrl: next.active.baseUrl }, pending)
      ) {
        // 编辑提供商前已用新密钥拉取到模型目录，活动连接视为已验证
        next = (await clients.modelProfiles.call('activate', {
          profile: { ...next.active, verified: true },
          language: ctx.tuiConfig.language,
        })) as ModelRegistryState
      }
      applyModelState(shared, next)
      exitProviderForm()
      if (original) {
        ctx.renderer.notify(ctx.copy().picker.providerUpdated, 'status')
      } else if (!shared.modelName || ctx.retryText !== null) {
        const group = shared.modelState.groups.find((item) => sameProvider(item, pending))
        ctx.hooks.openModels(group ?? null)
      } else {
        ctx.renderer.notify(ctx.copy().picker.providerSaved, 'status')
      }
    } catch (error) {
      ctx.setupMessage = ctx.copy().picker.saveProviderFailed(messageOf(error))
      publishSetup()
    } finally {
      ctx.savingProvider = false
    }
  }

  ctx.hooks.chooseOption = chooseOption
  ctx.hooks.beginSetup = beginSetup
  ctx.hooks.closeAsk = closeAsk

  return {
    askApproval,
    syncAsk,
    closeAsk,
    submitAsk,
    cancelAsk,
    openAsk,
    openApproval,
    promptText,
    chooseOption,
    handleAskHit,
    handleAskKey,
    dangerModal,
    finishDanger,
    confirmDangerStep,
    confirmDanger,
    showLanguage,
    confirmLanguage,
    showPreferences,
    publishPreferences,
    togglePreference,
    savePreferences,
    skipPreferences,
    showTrust,
    confirmTrust,
    publishSetup,
    beginSetup,
    openProviderForm,
    choosePreset,
    focusProviderField,
    editProviderField,
    confirmProvider,
    backSetup,
    exitProviderForm,
  }
}
