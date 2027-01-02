import {
  clampSelect,
  colorEnabled,
  createInlineInput,
  createTheme,
  inlineInputKey,
  padToWidth,
  selectRows,
  textWidth,
} from '../../../tui/src/index.ts'
import type { Key } from '../../../tui/src/index.ts'
import { listThemeNames } from '../config.ts'
import type { TuiConfig } from '../config.ts'
import { messageOf } from '../message.ts'
import { findSavedProvider, savedProviderOptions } from '../saved-providers.ts'
import { pluginStatus } from '../shared.ts'
import type { InteractiveContext, SettingItem } from './context.ts'

export function createSettingsPanel(ctx: InteractiveContext) {
  const { clients } = ctx.shared

  function settingItems(): SettingItem[] {
    const c = ctx.copy().settings
    const recapProvider = ctx.settingsValues['recap.provider'] ?? 'current'
    const provider = ctx.settingsValues['approver.provider'] ?? 'current'
    const savedProviders = savedProviderOptions(ctx.settingsValues)
    const providerNames = savedProviders.map((entry) => entry.name)
    const recapChoices = ['current', ...providerNames, 'endpoint']
    if (recapProvider.length > 0 && !recapChoices.includes(recapProvider)) {
      recapChoices.splice(recapChoices.length - 1, 0, recapProvider)
    }
    const recapSaved =
      recapProvider !== 'current' && recapProvider !== 'endpoint' && !recapProvider.includes('/')
        ? findSavedProvider(savedProviders, recapProvider)
        : undefined
    const recapCurrentModel = (ctx.settingsValues['recap.model'] ?? '').trim()
    const recapModelItem: SettingItem[] =
      recapProvider === 'endpoint'
        ? [
            { key: 'recap.baseUrl', label: c.recapEndpoint, kind: 'text' },
            { key: 'recap.model', label: c.recapModelName, kind: 'text' },
            { key: 'recap.apiKey', label: c.recapApiKey, kind: 'secret' },
          ]
        : recapProvider !== 'current' && !recapProvider.includes('/')
          ? recapSaved !== undefined && recapSaved.models.length > 0
            ? [
                {
                  key: 'recap.model',
                  label: c.recapModelName,
                  kind: 'choice',
                  values:
                    recapCurrentModel.length > 0 && !recapSaved.models.includes(recapCurrentModel)
                      ? [recapCurrentModel, ...recapSaved.models]
                      : [...recapSaved.models],
                  ...(recapSaved.models[0] !== undefined
                    ? { defaultValue: recapSaved.models[0] }
                    : {}),
                },
              ]
            : [{ key: 'recap.model', label: c.recapModelName, kind: 'text' }]
          : []

    const approverChoices = ['current', ...providerNames, 'endpoint', 'allow-all', 'ask']
    if (provider.length > 0 && !approverChoices.includes(provider)) {
      approverChoices.splice(approverChoices.length - 3, 0, provider)
    }
    const approverSaved =
      provider !== 'current' &&
      provider !== 'endpoint' &&
      provider !== 'allow-all' &&
      provider !== 'ask' &&
      !provider.includes('/')
        ? findSavedProvider(savedProviders, provider)
        : undefined
    const approverCurrentModel = (ctx.settingsValues['approver.model'] ?? '').trim()
    const approverModelItem: SettingItem[] =
      provider === 'endpoint'
        ? [
            { key: 'approver.baseUrl', label: c.approverEndpoint, kind: 'text' },
            { key: 'approver.model', label: c.approverModel, kind: 'text' },
            { key: 'approver.apiKey', label: c.approverApiKey, kind: 'secret' },
          ]
        : provider !== 'current' &&
            provider !== 'allow-all' &&
            provider !== 'ask' &&
            !provider.includes('/')
          ? approverSaved !== undefined && approverSaved.models.length > 0
            ? [
                {
                  key: 'approver.model',
                  label: c.approverModel,
                  kind: 'choice',
                  values:
                    approverCurrentModel.length > 0 &&
                    !approverSaved.models.includes(approverCurrentModel)
                      ? [approverCurrentModel, ...approverSaved.models]
                      : [...approverSaved.models],
                  ...(approverSaved.models[0] !== undefined
                    ? { defaultValue: approverSaved.models[0] }
                    : {}),
                },
              ]
            : [{ key: 'approver.model', label: c.approverModel, kind: 'text' }]
          : []
    return [
      {
        key: 'theme',
        label: c.theme,
        kind: 'choice',
        values: listThemeNames().length > 0 ? listThemeNames() : [ctx.tuiConfig.theme],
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
        key: 'hiddenModels',
        label: c.hiddenModels,
        kind: 'choice',
        values: ['strict', 'tabs'],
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
        values: recapChoices,
      },
      ...recapModelItem,
      {
        key: 'approver.provider',
        label: c.approver,
        kind: 'choice',
        values: approverChoices,
      },
      ...approverModelItem,
      ...ctx.settingsSchema,
    ]
  }

  function settingsTabs(): readonly string[] {
    return ctx.copy().settings.tabs
  }

  function settingsItemsForTab(): SettingItem[] {
    const all = settingItems()
    const display = [
      'theme',
      'language',
      'notify',
      'copyOnSelect',
      'scrollOnSend',
      'suggestionLimit',
      'panelHeight',
      'scrollbar',
      'hiddenModels',
    ]
    if (ctx.settingsTab === 1) return all.filter((item) => item.key.startsWith('recap.'))
    if (ctx.settingsTab === 2) return all.filter((item) => item.key.startsWith('approver.'))
    return all.filter(
      (item) =>
        display.includes(item.key) ||
        (!item.key.startsWith('recap.') && !item.key.startsWith('approver.')),
    )
  }

  function settingsVisibleItems(): SettingItem[] {
    const query = ctx.settingsSearch.trim().toLowerCase()
    const items = settingsItemsForTab()
    if (query.length === 0) return items
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(query) || item.key.toLowerCase().includes(query),
    )
  }

  function settingValue(item: SettingItem): string {
    if (item.key === 'theme' || item.key === 'language') return ctx.tuiConfig[item.key]
    if (item.key === 'notify') return ctx.tuiConfig.notify
    if (item.key === 'copyOnSelect') return ctx.tuiConfig.copyOnSelect
    if (item.key === 'scrollOnSend') return ctx.tuiConfig.scrollOnSend
    if (item.key === 'panelHeight') return String(ctx.tuiConfig.panelHeight)
    if (item.key === 'scrollbar') return ctx.tuiConfig.scrollbar
    if (item.key === 'hiddenModels') return ctx.tuiConfig.hiddenModels
    if (item.key === 'suggestionLimit') return String(ctx.tuiConfig.suggestionLimit)
    if (item.key === 'recap.enabled') return ctx.settingsValues['recap.enabled'] ?? 'on'
    if (item.key === 'recap.provider') return ctx.settingsValues['recap.provider'] ?? 'current'
    if (item.key === 'approver.provider') return ctx.settingsValues['approver.provider'] ?? 'current'
    if (item.key === 'recap.model' || item.key === 'approver.model') {
      const stored = (ctx.settingsValues[item.key] ?? '').trim()
      if (stored.length === 0 && item.defaultValue !== undefined) return item.defaultValue
      return stored
    }
    return ctx.settingsValues[item.key] ?? item.defaultValue ?? ''
  }

  function settingDisplay(item: SettingItem): string {
    const c = ctx.copy().settings
    const value = settingValue(item)
    if (item.kind === 'secret') return value.length > 0 ? c.secretSet : c.valueEmpty
    if (item.key === 'recap.provider') {
      const labels: Record<string, string> = {
        current: c.approverCurrent,
        endpoint: c.approverEndpointValue,
      }
      return labels[value] ?? value
    }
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
    const c = ctx.copy().settings
    const items = settingsVisibleItems()
    ctx.settingsIndex = clampSelect(ctx.settingsIndex, items.length)
    const theme = createTheme(colorEnabled(), ctx.colors())
    const editing = ctx.settingsEdit
    const kvStyle = ctx.themeLayout().style
    const kvGap = Math.max(1, kvStyle?.kvGap ?? 2)
    const kvSpacer = ' '.repeat(kvGap)
    const labelWidth = Math.max(0, ...items.map((item) => textWidth(item.label)))
    const currentLabel = padToWidth(items[ctx.settingsIndex]?.label ?? '', labelWidth)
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
            prefix: `${currentLabel}${kvSpacer}`,
          }
    const rows = selectRows(
      {
        options: items.map((item) => ({
          label: `${padToWidth(item.label, labelWidth)}${kvSpacer}`,
          description: settingDisplay(item),
        })),
        index: ctx.settingsIndex,
        showSelection: ctx.settingsFocus === 'content',
        width: Math.max(1, ctx.terminal.columns - 3),
        ...(input === undefined ? {} : { input, inputIndex: ctx.settingsIndex }),
      },
      theme,
    )
    const lines = [
      ...rows.map((row) => row.text),
      theme.faint(
        editing !== null
          ? c.save
          : ctx.settingsFocus === 'tabs'
            ? c.tabsHint
            : ctx.settingsFocus === 'search'
              ? c.searchHint
              : c.listHint,
      ),
    ]
    ctx.set({
      type: 'modal',
      modal: {
        title: c.title,
        lines,
        selectCount: items.length,
        tabs: settingsTabs(),
        tabIndex: ctx.settingsTab,
        tabFocus: ctx.settingsFocus,
        search: ctx.settingsSearch,
        searchActive: ctx.settingsFocus === 'search',
        searchPlaceholder: c.searchPlaceholder,
        pinned: 3,
        reserve: 1,
        dismissible: true,
        ensureVisible: ctx.settingsIndex,
      },
    })
    ctx.settingsOpen = true
  }

  async function openSettings(startIndex = 0): Promise<void> {
    try {
      ctx.settingsValues = (await clients.settings.call('all', {})) as Record<string, string>
    } catch (error) {
      ctx.settingsValues = {}
      ctx.setError(ctx.copy().settings.readFailed(messageOf(error)))
    }

    ctx.settingsSchema = []
    let activePlugins: Set<string> | null = null
    try {
      activePlugins = new Set(
        (await pluginStatus(clients))
          .filter((plugin) => plugin.state === 'active' || plugin.state === 'standby')
          .map((plugin) => plugin.name),
      )
    } catch {
      // 插件状态不可用时不过滤注册项，避免把本可用的配置藏掉
    }
    try {
      const groups = (await clients.settings.call('schema', {})) as Array<{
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
          ctx.settingsSchema.push({
            key,
            label: `[${plugin}] ${label}`,
            kind,
            ...(values === undefined ? {} : { values }),
            ...(defaultValue === undefined ? {} : { defaultValue }),
          })
        }
      }
    } catch (error) {
      ctx.setError(ctx.copy().settings.readSchemaFailed(messageOf(error)))
    }

    ctx.providerOpen = false
    ctx.sessionsOpen = false
    ctx.settingsEdit = null
    ctx.settingsTab = 0
    ctx.settingsFocus = 'tabs'
    ctx.settingsSearch = ''
    ctx.settingsIndex = startIndex
    settingsModal()
  }

  function closeSettings(): void {
    ctx.settingsEdit = null
    ctx.settingsOpen = false
    ctx.set({ type: 'modal', modal: null })
  }

  function saveSetting(patch: Partial<TuiConfig>): void {
    try {
      ctx.applyTuiConfig(patch)
    } catch (error) {
      ctx.setError(ctx.copy().autocompact.saveFailed(messageOf(error)))
    }
  }

  async function saveStored(key: string, value: string): Promise<void> {
    try {
      await clients.settings.call('set', { key, value })
      ctx.settingsValues[key] = value
    } catch (error) {
      ctx.setError(ctx.copy().autocompact.saveFailed(messageOf(error)))
    }
  }

  async function cycleSetting(item: SettingItem, delta: number): Promise<void> {
    if (item.kind === 'boolean') {
      if (item.key === 'notify') {
        saveSetting({ notify: ctx.tuiConfig.notify === 'on' ? 'off' : 'on' })
      } else if (item.key === 'copyOnSelect') {
        saveSetting({ copyOnSelect: ctx.tuiConfig.copyOnSelect === 'on' ? 'off' : 'on' })
      } else if (item.key === 'scrollOnSend') {
        saveSetting({ scrollOnSend: ctx.tuiConfig.scrollOnSend === 'on' ? 'off' : 'on' })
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
      if (item.key === 'hiddenModels') {
        saveSetting({ hiddenModels: next as TuiConfig['hiddenModels'] })
        settingsModal()
        return
      }
      await saveStored(item.key, next)
      if (item.key === 'approver.provider' || item.key === 'recap.provider') {
        const selected = findSavedProvider(savedProviderOptions(ctx.settingsValues), next)
        if (selected !== undefined && selected.models.length > 0) {
          const modelKey = item.key === 'approver.provider' ? 'approver.model' : 'recap.model'
          const existing = (ctx.settingsValues[modelKey] ?? '').trim()
          if (existing.length === 0 || !selected.models.includes(existing)) {
            await saveStored(modelKey, selected.models[0] ?? '')
          }
        }
      }
      settingsModal()
    }
  }

  async function activateSetting(): Promise<void> {
    const item = settingsVisibleItems()[ctx.settingsIndex]
    if (item === undefined) return
    if (item.kind === 'boolean' || item.kind === 'choice') {
      await cycleSetting(item, 1)
      return
    }
    const value = settingValue(item)
    ctx.settingsEdit = {
      key: item.key,
      input: createInlineInput(value, value.length, item.kind === 'secret'),
    }
    settingsModal()
  }

  function handleSettingsKey(key: Key, forceCancel = false): void {
    if (ctx.settingsEdit !== null) {
      if (ctx.cancels(key, forceCancel)) {
        ctx.settingsEdit = null
        settingsModal()
        return
      }
      if (key.type === 'escape' || key.type === 'ctrl-c') return
      const edit = ctx.settingsEdit
      const result = inlineInputKey(edit.input, key)
      if (result.cancel === true) {
        ctx.settingsEdit = null
        settingsModal()
        return
      }
      if (result.submit !== undefined) {
        ctx.settingsEdit = null
        void saveStored(edit.key, result.submit).then(() => {
          if (ctx.settingsOpen) settingsModal()
        })
        return
      }
      ctx.settingsEdit = { key: edit.key, input: result.input }
      settingsModal()
      return
    }

    if (ctx.cancels(key, forceCancel) && ctx.settingsFocus !== 'search') {
      closeSettings()
      return
    }

    if (ctx.settingsFocus === 'search') {
      if (ctx.cancels(key, forceCancel)) {
        ctx.settingsFocus = ctx.settingsFocusBeforeSearch
      } else if (key.type === 'up') {
        ctx.settingsFocus = 'tabs'
      } else if (key.type === 'down' || key.type === 'enter') {
        ctx.settingsFocus = 'content'
      } else if (key.type === 'backspace') {
        ctx.settingsSearch = ctx.settingsSearch.slice(0, -1)
        ctx.settingsIndex = 0
      } else if (key.type === 'text') {
        ctx.settingsSearch += key.text
        ctx.settingsIndex = 0
      } else {
        return
      }
      settingsModal()
      return
    }

    const tabCount = settingsTabs().length
    if (ctx.settingsFocus === 'tabs') {
      if (key.type === 'text' && key.text === '/') {
        ctx.settingsFocusBeforeSearch = 'tabs'
        ctx.settingsFocus = 'search'
        settingsModal()
        return
      }
      if (key.type === 'left') {
        ctx.settingsTab = (ctx.settingsTab + tabCount - 1) % tabCount
        ctx.settingsIndex = 0
        settingsModal()
        return
      }
      if (key.type === 'right') {
        ctx.settingsTab = (ctx.settingsTab + 1) % tabCount
        ctx.settingsIndex = 0
        settingsModal()
        return
      }
      if (key.type === 'down') {
        ctx.settingsFocusBeforeSearch = 'tabs'
        ctx.settingsFocus = 'search'
        settingsModal()
        return
      }
      if (key.type === 'enter' || key.type === 'shift-tab') {
        ctx.settingsFocus = 'content'
        settingsModal()
      }
      return
    }

    if (key.type === 'shift-tab') {
      ctx.settingsFocus = 'tabs'
      settingsModal()
      return
    }

    if (key.type === 'text' && key.text === '/') {
      ctx.settingsFocusBeforeSearch = 'content'
      ctx.settingsFocus = 'search'
      settingsModal()
      return
    }

    const items = settingsVisibleItems()
    if (key.type === 'up') {
      if (ctx.settingsIndex === 0) {
        ctx.settingsFocusBeforeSearch = 'content'
        ctx.settingsFocus = 'search'
        settingsModal()
        return
      }
      ctx.settingsIndex = clampSelect(ctx.settingsIndex - 1, items.length)
      settingsModal()
      return
    }

    if (key.type === 'down') {
      ctx.settingsIndex = clampSelect(ctx.settingsIndex + 1, items.length)
      settingsModal()
      return
    }

    const item = items[ctx.settingsIndex]
    if (item === undefined) return

    if (item.kind === 'text' || item.kind === 'secret') {
      const value = settingValue(item)
      const mask = item.kind === 'secret'
      if (key.type === 'text') {
        const started = createInlineInput('', 0, mask)
        const result = inlineInputKey(started, key)
        ctx.settingsEdit = { key: item.key, input: result.input }
        settingsModal()
        return
      }
      if (key.type === 'enter' || key.type === 'right' || key.type === 'left') {
        ctx.settingsEdit = {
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

  return {
    settingsTabs,
    settingsVisibleItems,
    settingsModal,
    openSettings,
    closeSettings,
    activateSetting,
    handleSettingsKey,
  }
}
