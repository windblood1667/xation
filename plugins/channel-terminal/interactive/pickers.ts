import {
  clampSelect,
  colorEnabled,
  createTheme,
  moveSelect,
  selectRows,
} from '../../../tui/src/index.ts'
import type { Key } from '../../../tui/src/index.ts'
import { messageOf } from '../message.ts'
import {
  DEFAULT_MODEL_PROTOCOL,
  filterModelProfiles,
  filterVisibleModelProfiles,
  findProviderGroup,
  isProfileHidden,
  profileLabel,
  protocolBadge,
  sameModelProfile,
  sameProvider,
} from '../model-view.ts'
import type {
  ModelProfile,
  ModelQueryResolution,
  ModelRegistryState,
  ProviderGroup,
} from '../model-view.ts'
import { applyModelState, ensureModelState } from '../shared.ts'
import type { Preset } from '../shared.ts'
import type { InteractiveContext, ModelPickerChoice, PendingActionMenu, ProviderChoice } from './context.ts'

export function createPickers(
  ctx: InteractiveContext,
  dialogs: {
    confirmDanger: (title: string, lines: readonly string[], action: string) => Promise<boolean>
    openProviderForm: (
      name: string,
      url: string,
      key: string,
      protocol?: string,
      presets?: boolean,
      original?: ProviderGroup | null,
    ) => void
  },
) {
  const { shared } = ctx
  const { clients } = shared

  function activeProfile(): ModelProfile {
    return shared.modelState.active
  }

  function isActiveModelProfile(profile: ModelProfile): boolean {
    const active = activeProfile()
    return profile.baseUrl === active.baseUrl && profile.model === active.model
  }

  function hasHiddenModels(): boolean {
    return ctx.modelChoices.some((profile) => isProfileHidden(profile, shared.modelState.providers))
  }

  function modelTabsVisible(): boolean {
    return ctx.tuiConfig.hiddenModels === 'tabs' && hasHiddenModels()
  }

  function visibleModels(): ModelProfile[] {
    const allowed = filterVisibleModelProfiles(
      ctx.modelChoices,
      shared.modelState.providers,
      ctx.tuiConfig.hiddenModels,
      ctx.modelPickerTab === 1,
    )
    return filterModelProfiles(allowed, ctx.modelFilter)
  }

  function modelPickerOptions(): ModelPickerChoice[] {
    const visible = visibleModels()
    const choices: ModelPickerChoice[] = visible.map((profile) => ({
      kind: 'profile',
      profile,
    }))
    const query = ctx.modelFilter.trim()
    const normalizedQuery = query.toLowerCase().replace(/\s*\/\s*/g, '/')
    const exists = visible.some(
      (profile) =>
        profile.model.toLowerCase() === query.toLowerCase() ||
        `${profile.provider}/${profile.model}`.toLowerCase() === normalizedQuery,
    )
    if (query.length > 0 && !exists) {
      const scope = ctx.modelScope
      const current = activeProfile()
      const template =
        scope !== null
          ? scope.profiles[0] ?? {
              provider: scope.name,
              baseUrl: scope.baseUrl,
              apiKey: scope.apiKey,
              protocol:
                shared.modelState.providers.find((item) => sameProvider(item, scope))?.protocol ??
                DEFAULT_MODEL_PROTOCOL,
              verified: false,
              model: query,
            }
          : current.baseUrl.length > 0 && current.provider.length > 0
            ? current
            : undefined
      if (template !== undefined) choices.push({ kind: 'new', template, model: query })
    }
    if (ctx.modelScope === null) {
      for (const group of shared.modelState.groups) {
        if (!query || group.name.toLowerCase().includes(query.toLowerCase())) {
          choices.push({ kind: 'scope', group })
        }
      }
      choices.push({ kind: 'providers' })
    } else {
      choices.push({ kind: 'refresh', group: ctx.modelScope })
    }
    choices.push({ kind: 'connect' })
    return choices
  }

  function modelModal(): void {
    const c = ctx.copy().picker
    const theme = createTheme(colorEnabled(), ctx.colors())
    const choices = modelPickerOptions()
    ctx.providerIndex = clampSelect(ctx.providerIndex, choices.length)
    const options = choices.map((choice) => {
      if (choice.kind === 'scope') {
        return { label: `${c.byProvider} · ${choice.group.name}`, description: choice.group.baseUrl }
      }
      if (choice.kind === 'refresh') return { label: c.refresh, description: choice.group.baseUrl }
      if (choice.kind === 'profile') {
        const description = [
          isActiveModelProfile(choice.profile) ? c.current : '',
          protocolBadge(choice.profile),
          ctx.modelScope === null ? choice.profile.baseUrl : '',
        ]
          .filter((part) => part.length > 0)
          .join(' · ')
        return {
          label:
            ctx.modelScope === null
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
      if (choice.kind === 'providers') return { label: c.manageProviders, description: '/provider' }
      return { label: c.addConnection, description: '/connect' }
    })
    const rows = selectRows(
      { options, index: ctx.providerIndex, width: Math.max(1, ctx.terminal.columns - 3) },
      theme,
    )
    ctx.set({
      type: 'modal',
      modal: {
        title: ctx.modelScope === null ? c.modelTitle : `${c.modelTitle} · ${ctx.modelScope.name}`,
        search: ctx.modelFilter,
        searchActive: true,
        searchPlaceholder: c.modelPlaceholder,
        lines: [...rows.map((row) => row.text), theme.faint(ctx.catalogMessage || c.modelHint)],
        selectCount: choices.length,
        pinned: 2,
        reserve: 1,
        dismissible: true,
        ensureVisible: ctx.providerIndex,
      },
    })
  }

  function providerModal(): void {
    if (ctx.choosingModel) {
      modelModal()
      return
    }
    const c = ctx.copy().picker
    const theme = createTheme(colorEnabled(), ctx.colors())
    ctx.providerIndex = clampSelect(ctx.providerIndex, ctx.providerChoices.length)
    const options = ctx.providerChoices.map((choice) => {
      if (choice.kind === 'group') {
        return {
          label: choice.group.name,
          description: c.providerSummary(choice.group.profiles.length, choice.group.baseUrl),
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
      { options, index: ctx.providerIndex, width: Math.max(1, ctx.terminal.columns - 3) },
      theme,
    )
    ctx.set({
      type: 'modal',
      modal: {
        title: c.providerTitle,
        lines: [...rows.map((row) => row.text), theme.faint(ctx.providerMessage || c.selectHint)],
        selectCount: ctx.providerChoices.length,
        pinned: 1,
        reserve: 1,
        dismissible: true,
        ensureVisible: ctx.providerIndex,
      },
    })
    ctx.providerOpen = true
  }

  function openModelsNow(scope: ProviderGroup | null = null, initialFilter = ''): void {
    if (ctx.active !== null) {
      ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.switchWhileBusy })
      return
    }
    if (!ctx.providerOpen) ctx.pickerScroll = ctx.state.scroll
    ctx.catalogMessage = ''
    ctx.actionMenu = null
    ctx.actionMenuIndex = 0
    ctx.confirmingModelDelete = null
    ctx.modelScope = scope
    ctx.modelFilter = initialFilter
    ctx.modelPickerTab = 0
    ctx.modelChoices =
      scope === null
        ? shared.modelState.groups.flatMap((group) => group.profiles)
        : [...scope.profiles]
    const currentIndex = ctx.modelChoices.findIndex(isActiveModelProfile)
    ctx.providerIndex = initialFilter.length > 0 ? 0 : Math.max(0, currentIndex)
    ctx.choosingModel = true
    ctx.providerOpen = true
    ctx.set({ type: 'scroll', scroll: 0 })
    providerModal()
  }

  function openModels(scope: ProviderGroup | null = null, initialFilter = ''): void {
    if (shared.modelStateLoaded) {
      openModelsNow(scope, initialFilter)
      return
    }
    void ensureModelState(shared).then(
      () => openModelsNow(scope, initialFilter),
      (error: unknown) => ctx.setError(ctx.copy().view.readProvidersFailed(messageOf(error))),
    )
  }

  function closePicker(): void {
    ctx.discovery?.abort()
    ctx.discovery = null
    ctx.providerOpen = false
    ctx.choosingModel = false
    ctx.actionMenu = null
    ctx.actionMenuIndex = 0
    ctx.confirmingModelDelete = null
    ctx.providerMessage = ''
    ctx.modelScope = null
    ctx.modelFilter = ''
    ctx.set({ type: 'modal', modal: null })
    ctx.set({ type: 'scroll', scroll: ctx.pickerScroll })
  }

  function actionMenuTarget(menu: PendingActionMenu): string {
    return menu.kind === 'provider' ? menu.group.name : profileLabel(menu.profile)
  }

  function actionMenuModal(): void {
    const menu = ctx.actionMenu
    if (menu === null) return
    const c = ctx.copy().picker
    const theme = createTheme(colorEnabled(), ctx.colors())
    const labels = menu.kind === 'provider' ? [c.actionEdit, c.actionDelete] : [c.actionUse, c.actionDelete]
    const options = labels.map((label) => ({ label }))
    ctx.actionMenuIndex = clampSelect(ctx.actionMenuIndex, options.length)
    const rows = selectRows(
      { options, index: ctx.actionMenuIndex, width: Math.max(1, ctx.terminal.columns - 3) },
      theme,
    )
    ctx.set({
      type: 'modal',
      modal: {
        title: c.actionTitle(actionMenuTarget(menu)),
        lines: [...rows.map((row) => row.text), theme.faint(c.actionHint)],
        selectCount: options.length,
        pinned: 1,
        reserve: 1,
        dismissible: true,
        ensureVisible: ctx.actionMenuIndex,
      },
    })
  }

  function modelDeleteConfirmModal(profile: ModelProfile): void {
    const c = ctx.copy().picker
    const theme = createTheme(colorEnabled(), ctx.colors())
    const label = profileLabel(profile)
    const current = activeProfile()
    const isCurrent =
      current.baseUrl.length > 0 && current.model.length > 0 && sameModelProfile(profile, current)
    ctx.set({
      type: 'modal',
      modal: {
        title: c.deleteModelTitle(label),
        lines: [
          c.deleteModelSummary(label),
          ...(isCurrent ? [c.deleteModelActiveWarning] : []),
          theme.faint(c.confirmDeleteHint),
        ],
        selectCount: 0,
        pinned: 1,
        reserve: 1,
        dismissible: true,
      },
    })
  }

  async function openProviderPicker(message = ''): Promise<void> {
    if (ctx.active !== null) {
      ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.switchWhileBusy })
      return
    }
    if (!ctx.providerOpen) ctx.pickerScroll = ctx.state.scroll
    ctx.actionMenu = null
    ctx.actionMenuIndex = 0
    ctx.confirmingModelDelete = null
    ctx.providerMessage = message
    ctx.choosingModel = false
    ctx.modelScope = null
    await ensureModelState(shared)
    const groups = shared.modelState.groups
    let presets: Preset[] = []
    if (clients.setup !== undefined) {
      try {
        const loaded = (await clients.setup.call('presets', {
          language: ctx.tuiConfig.language,
        })) as Preset[]
        presets = Array.isArray(loaded) ? loaded : []
      } catch (error) {
        ctx.setError(ctx.copy().view.readProvidersFailed(messageOf(error)))
      }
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
    ctx.providerChoices = choices
    const active = activeProfile()
    ctx.providerIndex = Math.max(
      0,
      groups.findIndex(
        (group) => group.name === active.provider && group.baseUrl === active.baseUrl,
      ),
    )
    ctx.settingsOpen = false
    ctx.sessionsOpen = false
    providerModal()
  }

  async function switchToProfile(profile: ModelProfile): Promise<void> {
    if (ctx.modelSwitch) return
    if (clients.modelProfiles === undefined) {
      ctx.setError(ctx.copy().command.modelNotConfigured)
      return
    }
    if (shared.modelState.pinned) {
      ctx.setError(ctx.copy().view.modelPinned)
      return
    }
    const change = clients.modelProfiles
      .call('saveAndActivate', {
        // 用户主动选定模型时，提供商已经通过目录发现完成连通性验证
        profile: { ...profile, verified: true },
        language: ctx.tuiConfig.language,
      })
      .then(
        (next) => {
          applyModelState(shared, next as ModelRegistryState)
          return true
        },
        (error: unknown) => {
          ctx.setError(ctx.copy().view.modelSwitchFailed(messageOf(error)))
          return false
        },
      )
    ctx.modelSwitch = change
    try {
      if (await change) await ctx.syncModelStatusUi(ctx.copy().picker.providerSelected(profileLabel(profile)))
    } finally {
      ctx.modelSwitch = null
    }
  }

  async function addModelWithTemplate(template: ModelProfile, model: string): Promise<void> {
    if (shared.modelState.pinned) {
      ctx.setError(ctx.copy().view.modelPinned)
      return
    }
    if (template.provider.trim().length === 0 || template.baseUrl.trim().length === 0) {
      ctx.setError(ctx.copy().command.modelNotConfigured)
      return
    }
    await switchToProfile({
      provider: template.provider,
      baseUrl: template.baseUrl,
      apiKey: template.apiKey,
      model,
      protocol: template.protocol,
      verified: false,
    })
  }

  async function changeModelProtocol(value: string): Promise<void> {
    if (ctx.active !== null) {
      ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.switchWhileBusy })
      return
    }
    if (clients.modelProfiles === undefined) {
      ctx.setError(ctx.copy().command.modelNotConfigured)
      return
    }
    if (shared.modelState.pinned) {
      ctx.setError(ctx.copy().view.modelPinned)
      return
    }
    try {
      const result = (await clients.modelProfiles.call('setProtocol', { protocol: value })) as {
        ok: boolean
        protocol?: string
        state: ModelRegistryState
      }
      applyModelState(shared, result.state)
      if (!result.ok || !result.protocol) {
        const active = activeProfile()
        ctx.setError(
          active.baseUrl.length === 0 || active.model.length === 0
            ? ctx.copy().command.modelNotConfigured
            : ctx.copy().command.protocolUnknown(value, shared.modelState.availableProtocols),
        )
        return
      }
      await ctx.syncModelStatusUi(ctx.copy().command.protocolSet(result.protocol))
    } catch (error) {
      ctx.setError(ctx.copy().view.modelSwitchFailed(messageOf(error)))
    }
  }

  async function chooseModelByText(query: string): Promise<void> {
    if (ctx.active !== null) {
      ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.switchWhileBusy })
      return
    }
    if (clients.modelProfiles === undefined) {
      ctx.setError(ctx.copy().command.modelNotConfigured)
      return
    }
    if (shared.modelState.pinned) {
      ctx.setError(ctx.copy().view.modelPinned)
      return
    }
    await ensureModelState(shared)
    const resolution = (await clients.modelProfiles.call('resolveQuery', {
      query,
    })) as ModelQueryResolution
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
    const groups = shared.modelState.groups
    const named = findProviderGroup(groups, query)
    if (named) {
      openModels(named)
      return
    }
    const scoped = groups.find((group) =>
      query.toLowerCase().startsWith(`${group.name.toLowerCase()}/`),
    )
    if (scoped) {
      openModels(scoped, query.slice(scoped.name.length + 1))
      return
    }
    openModels(!activeProfile().baseUrl && groups.length === 1 ? groups[0] ?? null : null, query)
  }

  async function connectFlow(initial?: {
    readonly provider?: string
    readonly baseUrl?: string
    readonly apiKey?: string
    readonly protocol?: string
  }): Promise<void> {
    if (ctx.active !== null) {
      ctx.renderer.notify(ctx.copy().view.switchWhileBusy, 'status')
      return
    }
    if (!shared.modelStateLoaded) await ensureModelState(shared)
    dialogs.openProviderForm(
      initial?.provider ?? '',
      initial?.baseUrl ?? '',
      initial?.apiKey ?? '',
      initial?.protocol,
    )
  }

  function editProvider(group: ProviderGroup): void {
    if (ctx.active !== null) {
      ctx.renderer.notify(ctx.copy().view.switchWhileBusy, 'status')
      return
    }
    if (shared.modelState.pinned) {
      ctx.setError(ctx.copy().view.modelPinned)
      return
    }
    const open = () => {
      const protocol =
        shared.modelState.providers.find((item) => sameProvider(item, group))?.protocol ??
        group.profiles[0]?.protocol
      dialogs.openProviderForm(group.name, group.baseUrl, group.apiKey, protocol, false, group)
    }
    if (!shared.modelStateLoaded) {
      void ensureModelState(shared).then(open, (error: unknown) => ctx.setError(messageOf(error)))
      return
    }
    open()
  }

  async function deleteProvider(group: ProviderGroup): Promise<void> {
    if (ctx.deletingSelection) return
    if (clients.modelProfiles === undefined) {
      ctx.actionMenu = null
      await openProviderPicker(ctx.copy().command.modelNotConfigured)
      return
    }
    ctx.deletingSelection = true
    const picker = ctx.copy().picker
    const modelCount = group.profiles.length
    try {
      let result: { state: ModelRegistryState; deactivated: boolean }
      try {
        result = (await clients.modelProfiles.call('deleteProvider', {
          name: group.name,
          baseUrl: group.baseUrl,
        })) as { state: ModelRegistryState; deactivated: boolean }
      } catch (error) {
        ctx.actionMenu = null
        await openProviderPicker(picker.deleteProviderFailed(group.name, messageOf(error)))
        return
      }
      ctx.actionMenu = null
      applyModelState(shared, result.state)
      if (result.deactivated) {
        ctx.set({ type: 'status', status: { model: shared.modelName } })
        ctx.set({ type: 'effort', effort: shared.effort })
      }
      await openProviderPicker(picker.deleteProviderDeleted(group.name, modelCount, result.deactivated))
    } finally {
      ctx.deletingSelection = false
    }
  }

  async function requestDeleteProvider(group: ProviderGroup): Promise<void> {
    const picker = ctx.copy().picker
    const active = activeProfile()
    const activeInGroup =
      active.baseUrl.length > 0 &&
      active.model.length > 0 &&
      sameProvider({ name: active.provider, baseUrl: active.baseUrl }, group)
    if (activeInGroup && shared.modelState.pinned) {
      ctx.actionMenu = null
      ctx.providerMessage = ctx.copy().view.modelPinned
      providerModal()
      return
    }
    const lines = [
      picker.deleteProviderSummary(
        group.name,
        group.baseUrl,
        group.profiles.length,
        group.profiles.map((profile) => profile.model).join(ctx.copy().common.listSeparator),
      ),
      picker.deleteProviderKeyWarning,
      ...(activeInGroup ? [picker.deleteProviderActiveWarning] : []),
    ]
    const confirmed = await dialogs.confirmDanger(
      picker.deleteProviderTitle(group.name),
      lines,
      picker.deleteProviderAction(group.name),
    )
    if (!confirmed) {
      if (ctx.providerOpen && !ctx.choosingModel) actionMenuModal()
      return
    }
    await deleteProvider(group)
  }

  function requestDeleteModel(profile: ModelProfile): void {
    const active = activeProfile()
    const current =
      active.baseUrl.length > 0 && active.model.length > 0 && sameModelProfile(profile, active)
    if (current && shared.modelState.pinned) {
      ctx.actionMenu = null
      ctx.catalogMessage = ctx.copy().view.modelPinned
      modelModal()
      return
    }
    ctx.confirmingModelDelete = profile
    modelDeleteConfirmModal(profile)
  }

  async function deleteModel(profile: ModelProfile): Promise<void> {
    if (ctx.deletingSelection) return
    if (clients.modelProfiles === undefined) {
      ctx.actionMenu = null
      ctx.catalogMessage = ctx.copy().command.modelNotConfigured
      modelModal()
      return
    }
    ctx.deletingSelection = true
    const picker = ctx.copy().picker
    try {
      let result: { state: ModelRegistryState; deactivated: boolean }
      try {
        result = (await clients.modelProfiles.call('deleteModel', {
          provider: profile.provider,
          baseUrl: profile.baseUrl,
          model: profile.model,
        })) as { state: ModelRegistryState; deactivated: boolean }
      } catch (error) {
        ctx.actionMenu = null
        ctx.catalogMessage = picker.deleteModelFailed(profileLabel(profile), messageOf(error))
        modelModal()
        return
      }
      ctx.actionMenu = null
      ctx.confirmingModelDelete = null
      applyModelState(shared, result.state)
      if (result.deactivated) {
        ctx.set({ type: 'status', status: { model: shared.modelName } })
        ctx.set({ type: 'effort', effort: shared.effort })
      }
      if (ctx.modelScope !== null) {
        const previousScope = ctx.modelScope
        ctx.modelScope =
          shared.modelState.groups.find((group) => sameProvider(group, previousScope)) ?? null
      }
      ctx.modelChoices =
        ctx.modelScope === null
          ? shared.modelState.groups.flatMap((group) => group.profiles)
          : [...ctx.modelScope.profiles]
      ctx.catalogMessage = picker.deleteModelDeleted(profileLabel(profile), result.deactivated)
      modelModal()
    } finally {
      ctx.deletingSelection = false
    }
  }

  function chooseActionMenu(index: number): void {
    const menu = ctx.actionMenu
    if (menu === null) return
    const selected = clampSelect(index, 2)
    if (menu.kind === 'provider') {
      if (selected === 0) {
        ctx.actionMenu = null
        ctx.actionMenuIndex = 0
        closePicker()
        editProvider(menu.group)
        return
      }
      void requestDeleteProvider(menu.group)
      return
    }
    if (selected === 0) {
      ctx.actionMenu = null
      ctx.actionMenuIndex = 0
      closePicker()
      void switchToProfile(menu.profile)
      return
    }
    requestDeleteModel(menu.profile)
  }

  async function refreshCatalog(group: ProviderGroup): Promise<void> {
    if (ctx.discovery) return
    if (clients.modelProfiles === undefined) {
      ctx.catalogMessage = ctx.copy().command.modelNotConfigured
      modelModal()
      return
    }
    const controller = new AbortController()
    ctx.discovery = controller
    ctx.catalogMessage = ctx.copy().setup.waiting
    modelModal()
    try {
      const models = (await clients.modelProfiles.call(
        'discover',
        { baseUrl: group.baseUrl, apiKey: group.apiKey },
        { signal: controller.signal },
      )) as string[]
      if (controller.signal.aborted) return
      if (models.length > 0) {
        const protocol =
          shared.modelState.providers.find((item) => sameProvider(item, group))?.protocol ??
          group.profiles[0]?.protocol ??
          DEFAULT_MODEL_PROTOCOL
        const next = (await clients.modelProfiles.call('saveProvider', {
          name: group.name,
          baseUrl: group.baseUrl,
          apiKey: group.apiKey,
          protocol,
          models,
        })) as ModelRegistryState
        if (controller.signal.aborted) return
        applyModelState(shared, next)
        ctx.modelScope =
          shared.modelState.groups.find((item) => sameProvider(item, group)) ?? group
        ctx.modelChoices = [...ctx.modelScope.profiles]
        ctx.modelFilter = ''
        ctx.providerIndex = 0
      }
      ctx.catalogMessage = models.length
        ? ctx.copy().picker.refreshOk(models.length)
        : ctx.copy().picker.refreshFailed
    } catch (error) {
      if (!controller.signal.aborted) {
        ctx.catalogMessage = ctx.copy().picker.saveProviderFailed(messageOf(error))
      }
    } finally {
      if (ctx.discovery === controller) {
        ctx.discovery = null
        modelModal()
      }
    }
  }

  function chooseProvider(index: number): void {
    if (ctx.discovery) return
    if (ctx.choosingModel) {
      const choices = modelPickerOptions()
      const selected = clampSelect(index, choices.length)
      const choice = choices[selected]
      if (choice === undefined) return
      if (choice.kind === 'scope') {
        openModels(choice.group)
        return
      }
      if (choice.kind === 'refresh') {
        void refreshCatalog(choice.group)
        return
      }
      if (choice.kind === 'profile') {
        ctx.actionMenu = { kind: 'model', profile: choice.profile, index: selected }
        ctx.actionMenuIndex = 0
        ctx.providerIndex = selected
        actionMenuModal()
        return
      }
      if (choice.kind === 'new') {
        closePicker()
        void addModelWithTemplate(choice.template, choice.model)
        return
      }
      if (choice.kind === 'providers') {
        ctx.providerOpen = false
        ctx.choosingModel = false
        ctx.modelScope = null
        ctx.set({ type: 'modal', modal: null })
        void openProviderPicker()
        return
      }
      closePicker()
      void connectFlow()
      return
    }

    const selected = clampSelect(index, ctx.providerChoices.length)
    const choice = ctx.providerChoices[selected]
    if (choice === undefined) return
    if (choice.kind === 'group') {
      ctx.actionMenu = { kind: 'provider', group: choice.group, index: selected }
      ctx.actionMenuIndex = 0
      ctx.providerIndex = selected
      actionMenuModal()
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
    if (ctx.deletingSelection) return
    if (ctx.confirmingModelDelete !== null) {
      if (ctx.cancels(key, forceCancel)) {
        ctx.confirmingModelDelete = null
        actionMenuModal()
        return
      }
      if (key.type === 'enter') {
        const profile = ctx.confirmingModelDelete
        ctx.confirmingModelDelete = null
        void deleteModel(profile)
      }
      return
    }
    if (ctx.actionMenu !== null) {
      if (ctx.cancels(key, forceCancel)) {
        ctx.actionMenu = null
        ctx.actionMenuIndex = 0
        if (ctx.choosingModel) modelModal()
        else providerModal()
        return
      }
      if (key.type === 'up' || key.type === 'down' || key.type === 'wheel') {
        ctx.actionMenuIndex = moveSelect(
          ctx.actionMenuIndex,
          (key.type === 'wheel' ? key.direction : key.type) === 'up' ? -1 : 1,
          2,
        )
        actionMenuModal()
        return
      }
      if (key.type === 'enter') chooseActionMenu(ctx.actionMenuIndex)
      return
    }
    if (ctx.cancels(key, forceCancel)) {
      if (ctx.choosingModel && ctx.modelScope !== null) {
        ctx.discovery?.abort()
        ctx.discovery = null
        openModels()
        return
      }
      ctx.retryText = null
      ctx.retryImages = []
      closePicker()
      return
    }
    if (ctx.discovery) return
    if (ctx.choosingModel && key.type === 'ctrl' && key.key === 'i' && modelTabsVisible()) {
      ctx.modelPickerTab = ctx.modelPickerTab === 0 ? 1 : 0
      ctx.providerIndex = 0
      modelModal()
      return
    }
    if (ctx.choosingModel && (key.type === 'text' || key.type === 'backspace')) {
      ctx.catalogMessage = ''
      ctx.modelFilter =
        key.type === 'text' ? ctx.modelFilter + key.text : ctx.modelFilter.slice(0, -1)
      ctx.providerIndex = 0
      providerModal()
      return
    }
    if (key.type === 'up' || key.type === 'down' || key.type === 'wheel') {
      ctx.providerIndex = moveSelect(
        ctx.providerIndex,
        (key.type === 'wheel' ? key.direction : key.type) === 'up' ? -1 : 1,
        ctx.state.modal?.selectCount ?? 0,
      )
      providerModal()
      return
    }
    if (key.type === 'enter') chooseProvider(ctx.providerIndex)
  }

  ctx.hooks.openModels = openModels

  return {
    openModels,
    openProviderPicker,
    modelModal,
    providerModal,
    actionMenuModal,
    chooseActionMenu,
    chooseProvider,
    chooseModelByText,
    changeModelProtocol,
    connectFlow,
    editProvider,
    handleProviderKey,
  }
}
