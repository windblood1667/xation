import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import { commandCopy, parseCommandLanguage } from './copy.ts'
import type { CommandLanguage } from './copy.ts'

export interface CommandDeps {
  readonly loop: Client
  readonly model: Client
  readonly tools: Client
  readonly policy: Client
  readonly mode: Client
  readonly host: Client
  readonly settings: Client
  readonly diagnostics: Client
  readonly workspace: Client
  readonly market: Client
  readonly modelProfiles: Client
  readonly jobs?: Client
  readonly subagent?: Client
}

export interface CommandRequest {
  readonly text?: unknown
  readonly language?: unknown
  readonly lastAnswer?: unknown
  readonly sessionInput?: unknown
  readonly sessionOutput?: unknown
  readonly forceDanger?: unknown
}

export interface CommandResult {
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

interface PluginStatus {
  readonly name: string
  readonly version: string
  readonly state: string
  readonly provides?: Record<string, string>
  readonly requires?: Record<string, string>
  readonly reason?: string
}

interface ModeEntry {
  readonly name: string
  readonly label?: string
  readonly description?: string
  readonly source?: string
  readonly tools?: string
  readonly policy?: string
  readonly memory?: boolean
  readonly isPlan?: boolean
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function kernelVersion(): string {
  try {
    return fs.readFileSync(path.join(xationHome(), 'version'), 'utf8').trim() || 'dev'
  } catch {
    return 'dev'
  }
}

function storageLabel(storage: string, copy: ReturnType<typeof commandCopy>): string {
  if (storage === 'jsonl') return copy.storageJsonl
  if (storage === 'tree') return copy.storageTree
  if (storage === 'memory') return copy.storageMemory
  return storage.length > 0 ? storage : copy.storageUnknown
}

function formatMap(map: Record<string, string> | undefined): string {
  if (!map) return ''
  return Object.entries(map)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}@${v}`)
    .join(', ')
}

function mcpSource(
  sources: unknown,
): { readonly name?: unknown; readonly info?: unknown } | undefined {
  if (!Array.isArray(sources)) return undefined
  return sources.find((entry) => {
    if (entry === null || typeof entry !== 'object') return false
    const info = (entry as { info?: unknown }).info
    if (info === null || typeof info !== 'object') return false
    return (info as { sourceKind?: unknown }).sourceKind === 'mcp'
  }) as { readonly name?: unknown; readonly info?: unknown } | undefined
}

function profileText(profile: { readonly provider?: string; readonly model?: string } | null | undefined): string {
  if (!profile) return ''
  const model = profile.model ?? ''
  const provider = profile.provider ?? ''
  if (model.length === 0) return ''
  return provider.length > 0 ? `${provider}/${model}` : model
}

export function createCommandHub(deps: CommandDeps) {
  async function execute(input: CommandRequest): Promise<CommandResult> {
    const text = String(input.text ?? '').trim()
    if (!text.startsWith('/')) return { handled: false, output: '' }

    const language: CommandLanguage = parseCommandLanguage(input.language)
    const copy = commandCopy(language)
    const lastAnswer = typeof input.lastAnswer === 'string' ? input.lastAnswer : ''
    const sessionInput = typeof input.sessionInput === 'number' ? input.sessionInput : 0
    const sessionOutput = typeof input.sessionOutput === 'number' ? input.sessionOutput : 0
    const forceDanger = input.forceDanger === true

    const command = text.split(/\s+/)[0] ?? ''
    const rest = text.slice(command.length).trim()

    const interactiveOnly = new Set([
      '/rewind',
      '/usage',
      '/transcript',
      '/connect',
      '/doctor',
      '/autocompact',
      '/attach',
      '/detach',
    ])
    if (interactiveOnly.has(command)) {
      return { handled: true, output: copy.interactiveOnly(command) }
    }

    if (command === '/goal' && (rest === '' || rest === 'clear')) {
      let output = ''
      for await (const event of deps.loop.stream('turn', { text, language })) {
        if (event && typeof event === 'object' && 'text' in event && typeof event.text === 'string') {
          output += event.text
        }
      }
      return { handled: true, output: output.trim() }
    }

    switch (command) {
      case '/help':
        return { handled: true, output: [copy.helpTitle, ...copy.helpLines].join('\n') }

      case '/mode': {
        if (rest.length === 0) {
          const current = (await deps.mode.call('current', {})) as ModeEntry
          return {
            handled: true,
            mode: current.name,
            planModeActive: Boolean(current.isPlan),
            output: [
              `${current.name}${current.label ? ` (${current.label})` : ''}`,
              current.description ?? '',
              `tools: ${current.tools ?? ''} · policy: ${current.policy ?? ''} · memory: ${current.memory ? 'on' : 'off'}`,
            ]
              .filter((line) => line.length > 0)
              .join('\n'),
          }
        }
        if (rest === 'list') {
          const listed = (await deps.mode.call('list', {})) as {
            current: string
            modes: ModeEntry[]
            warnings: string[]
          }
          const lines = listed.modes.map((entry) => {
            const mark = entry.name === listed.current ? '* ' : '  '
            return `${mark}${entry.name} [${entry.source ?? ''}] tools=${entry.tools ?? ''} policy=${entry.policy ?? ''} — ${entry.description ?? ''}`
          })
          return { handled: true, output: [...lines, ...listed.warnings.map((w) => `! ${w}`)].join('\n') }
        }
        if (rest === 'reload') {
          const reloaded = (await deps.mode.call('reload', {})) as {
            current: string
            modes: ModeEntry[]
            warnings: string[]
          }
          return {
            handled: true,
            mode: reloaded.current,
            output: [
              `Reloaded ${reloaded.modes.length} mode(s) (current: ${reloaded.current})`,
              ...reloaded.warnings.map((w) => `! ${w}`),
            ].join('\n'),
          }
        }
        try {
          const switched = (await deps.mode.call('set', { name: rest })) as {
            mode: ModeEntry
            warnings: string[]
          }
          return {
            handled: true,
            mode: switched.mode.name,
            planModeActive: Boolean(switched.mode.isPlan),
            output: switched.warnings.map((w) => `! ${w}`).join('\n'),
          }
        } catch (error) {
          return { handled: true, output: errorText(error) }
        }
      }

      case '/plugins': {
        const plugins = (await deps.host.call('status', {})) as PluginStatus[]
        return {
          handled: true,
          output: plugins
            .map((plugin) =>
              copy.pluginDetail(
                plugin.name,
                plugin.version,
                plugin.state,
                formatMap(plugin.provides),
                formatMap(plugin.requires),
                plugin.reason ?? '',
              ),
            )
            .join('\n'),
        }
      }

      case '/version': {
        const plugins = (await deps.host.call('status', {})) as PluginStatus[]
        return {
          handled: true,
          output: [
            copy.kernel(kernelVersion()),
            ...plugins.map((plugin) => copy.pluginEntry(plugin.name, plugin.version, plugin.state)),
          ].join('\n'),
        }
      }

      case '/status': {
        let plugins: PluginStatus[] = []
        try {
          plugins = (await deps.host.call('status', {})) as PluginStatus[]
        } catch {
          // 插件状态不可用时仍然显示其余概览
        }
        const active = plugins.filter((p) => p.state === 'active').length
        const standby = plugins.filter((p) => p.state === 'standby').length
        let modelLabel = copy.unknown
        try {
          const info = (await deps.model.call('describe', {})) as {
            model?: unknown
            contextWindow?: unknown
          } | null
          if (info !== null && typeof info.model === 'string') {
            modelLabel =
              typeof info.contextWindow === 'number'
                ? copy.modelWithContext(info.model, info.contextWindow)
                : info.model
          }
        } catch {
          // 模型插件可以不实现 describe
        }
        let sessionLine = copy.sessionNotStarted
        try {
          const status = (await deps.loop.call('sessionStatus', {})) as {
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
                : copy.unknown
            sessionLine = copy.sessionLine(
              status.id,
              typeof status.turns === 'number' ? status.turns : undefined,
              storage,
              Number(status.tokens ?? 0),
            )
          }
        } catch {
          sessionLine = copy.sessionUnavailable
        }
        const wsInfo = (await deps.workspace.call('current', {})) as {
          workspace: string
          trusted: boolean
        }
        const lines = [
          copy.versionLine(kernelVersion(), active, plugins.length, standby),
          copy.modelLine(modelLabel),
          copy.workspaceLine(wsInfo.workspace),
          sessionLine,
          copy.trustLine(wsInfo.trusted),
        ]
        try {
          const sources = await deps.tools.call('sources', {})
          const entry = mcpSource(sources)
          if (entry === undefined) {
            lines.push(copy.mcpPluginMissing)
          } else {
            const info = (entry.info ?? {}) as {
              configured?: unknown
              connected?: unknown
              warnings?: unknown
            }
            const configured = Array.isArray(info.configured) ? info.configured.length : 0
            const connected = Array.isArray(info.connected) ? info.connected.length : 0
            const warnings = Array.isArray(info.warnings) ? info.warnings.length : 0
            lines.push(copy.mcpConnected(connected, configured, warnings))
          }
        } catch {
          lines.push(copy.mcpUnavailable)
        }
        const failed = plugins.filter((p) => p.state !== 'active' && p.state !== 'standby')
        if (failed.length > 0) {
          lines.push(
            copy.failedPlugins(failed.map((p) => `${p.name}(${p.state})`).join(copy.listSeparator)),
          )
        }
        return { handled: true, output: lines.join('\n') }
      }

      case '/mcp': {
        if (rest === 'reload') {
          try {
            const sources = await deps.tools.call('sources', {})
            const entry = mcpSource(sources)
            if (entry === undefined) return { handled: true, output: copy.mcpPluginMissing }
            const name = typeof entry.name === 'string' ? entry.name : ''
            if (name.length === 0) return { handled: true, output: copy.mcpSourceMissing }
            const info = (await deps.tools.call('reloadSource', { name })) as { warnings?: unknown }
            const warnings = Array.isArray(info.warnings)
              ? info.warnings.filter((value): value is string => typeof value === 'string')
              : []
            return {
              handled: true,
              output: copy.mcpReloaded(warnings.length > 0 ? `\n${warnings.join('\n')}` : ''),
            }
          } catch (error) {
            return { handled: true, output: copy.mcpReloadFailed(errorText(error)) }
          }
        }
        try {
          const sources = await deps.tools.call('sources', {})
          const entry = mcpSource(sources)
          if (entry === undefined) return { handled: true, output: copy.mcpPluginMissing }
          const info = (entry.info ?? {}) as {
            files?: unknown
            configured?: unknown
            connected?: unknown
            tools?: unknown
            warnings?: unknown
          }
          const strArr = (v: unknown) =>
            Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
          const files = strArr(info.files)
          const configured = strArr(info.configured)
          const connected = strArr(info.connected)
          const toolNames = strArr(info.tools)
          const warnings = strArr(info.warnings)
          const lines = [
            copy.mcpFiles(files.length),
            ...files.map((file) => `  ✓ ${file}`),
            copy.mcpServers(connected.length, configured.length),
          ]
          for (const name of configured) {
            const ok = connected.includes(name)
            const count = toolNames.filter((t) => t.startsWith(`mcp__${name}__`)).length
            lines.push(`  ${ok ? '✓' : '✗'} ${name}${ok ? copy.mcpTools(count) : ''}`)
          }
          for (const warning of warnings) lines.push(`  ! ${warning}`)
          return { handled: true, output: lines.join('\n') }
        } catch (error) {
          return { handled: true, output: copy.mcpReadFailed(errorText(error)) }
        }
      }

      case '/events': {
        const recent = (await deps.diagnostics.call('recent', { limit: 50 }, { idempotent: true })) as Array<{
          topic: string
          at: number
        }>
        if (recent.length === 0) return { handled: true, output: copy.noToolEvents }
        return {
          handled: true,
          output: recent.map((event) => `${new Date(event.at).toISOString()}  ${event.topic}`).join('\n'),
        }
      }

      case '/session': {
        const info = (await deps.loop.call('sessionInfo', {})) as {
          id: string
          resumed: boolean
          turns?: number
        }
        const current = (await deps.loop.call('sessionStorage', {})) as { storage?: string | null }
        const storage =
          current.storage === null || current.storage === undefined
            ? copy.unknown
            : storageLabel(current.storage, copy)
        return {
          handled: true,
          output: copy.sessionInfo(info.id, info.resumed, info.turns, storage),
        }
      }

      case '/sessions': {
        const list = (await deps.loop.call('sessions', {})) as Array<{
          id: string
          turns?: number
          preview: string
          storage?: string
        }>
        if (!Array.isArray(list) || list.length === 0) {
          return { handled: true, output: copy.noSavedSessions }
        }
        return {
          handled: true,
          output: list
            .map((entry, index) =>
              copy.sessionEntry(
                index + 1,
                entry.storage === undefined ? '' : `[${storageLabel(entry.storage, copy)}] `,
                entry.id,
                entry.turns,
                entry.preview,
              ),
            )
            .join('\n'),
        }
      }

      case '/storage': {
        try {
          const info = (await deps.loop.call('sessionBackends', {})) as {
            available?: string[]
            default?: string
          }
          const current = (await deps.loop.call('sessionStorage', {})) as { storage?: string | null }
          const available = Array.isArray(info.available) ? info.available : []
          if (available.length === 0) return { handled: true, output: copy.noStoragePlugins }
          return {
            handled: true,
            output: [
              copy.storageAvailable(
                available.map((s) => storageLabel(s, copy)).join(copy.listSeparator),
              ),
              copy.storageDefault(storageLabel(info.default ?? '', copy)),
              copy.storageCurrent(
                current.storage === null || current.storage === undefined
                  ? copy.unknown
                  : storageLabel(current.storage, copy),
              ),
            ].join('\n'),
          }
        } catch (error) {
          return { handled: true, output: errorText(error) }
        }
      }

      case '/convert': {
        const parts = rest.split(/\s+/).filter((p) => p.length > 0)
        const storage = parts[0] ?? ''
        const target = parts[1] ?? 'current'
        if (storage.length === 0) return { handled: true, output: copy.convertUsage }
        let sessionId = target
        if (sessionId === 'current') {
          const info = (await deps.loop.call('sessionInfo', {})) as { id?: string }
          sessionId = info.id ?? ''
        }
        if (sessionId.length === 0) return { handled: true, output: copy.noSessionToConvert }
        try {
          const result = (await deps.loop.call('convertSession', { sessionId, storage })) as {
            from: string
            to: string
            records: number
            converted: boolean
          }
          return {
            handled: true,
            output: result.converted
              ? copy.sessionConverted(
                  sessionId,
                  storageLabel(result.from, copy),
                  storageLabel(result.to, copy),
                  result.records,
                )
              : copy.sessionAlreadyUses(sessionId, storageLabel(result.to, copy)),
          }
        } catch (error) {
          return { handled: true, output: errorText(error) }
        }
      }

      case '/clear': {
        const storage = rest
        const result = (await deps.loop.call(
          'clear',
          storage.length > 0 ? { storage } : {},
        )) as { id: string }
        await deps.modelProfiles.call('clearSessionOverride', {})
        return {
          handled: true,
          clearedSession: true,
          output: copy.startedSession(
            result.id,
            storage.length > 0 ? storageLabel(storage, copy) : null,
          ),
        }
      }

      case '/compact': {
        const result = (await deps.loop.call('compact', {})) as {
          dropped: number
          messages: number
          summarized: boolean
        }
        if (result.dropped === 0) return { handled: true, output: copy.compactNothing }
        return {
          handled: true,
          output: result.summarized
            ? copy.compactSummarized(result.dropped, result.messages)
            : copy.compactDropped(result.dropped, result.messages),
        }
      }

      case '/resume': {
        if (rest.length === 0) return { handled: true, output: copy.resumeUsage }
        try {
          await deps.loop.call('resume', rest === 'latest' ? { latest: true } : { sessionId: rest })
          await deps.modelProfiles.call('clearSessionOverride', {})
          return { handled: true, output: '' }
        } catch (error) {
          return { handled: true, output: errorText(error) }
        }
      }

      case '/cd': {
        if (rest.length === 0) {
          const info = (await deps.workspace.call('current', {})) as { workspace: string }
          return { handled: true, output: copy.currentWorkspace(info.workspace) }
        }
        const switched = (await deps.workspace.call('switch', {
          path: rest,
          language,
        })) as { ok: boolean; message: string; workspace?: string }
        return {
          handled: true,
          output: switched.message,
          ...(switched.workspace === undefined ? {} : { workspace: switched.workspace }),
        }
      }

      case '/init': {
        const result = (await deps.workspace.call('initMemory', { language })) as { message: string }
        return { handled: true, output: result.message }
      }

      case '/trust': {
        if (rest === 'add') {
          const result = (await deps.workspace.call('trust', {})) as {
            alreadyTrusted: boolean
            path: string
          }
          return {
            handled: true,
            output: result.alreadyTrusted
              ? copy.trustGranted(result.path)
              : copy.trustGrantedReload(result.path),
          }
        }
        const info = (await deps.workspace.call('isTrusted', {})) as {
          trusted: boolean
          path: string
          trustPath: string
        }
        return {
          handled: true,
          output: info.trusted
            ? copy.trustStatus(info.path, info.trustPath)
            : copy.trustNotGranted(info.path),
        }
      }

      case '/diff': {
        try {
          const output = (await deps.workspace.call('diff', {
            statOnly: rest === '--stat',
          })) as { status: string; stat: string; patch: string; hasChanges: boolean }
          if (!output.hasChanges) return { handled: true, output: copy.noChanges }
          return {
            handled: true,
            output: [output.status, output.stat, output.patch].filter((p) => p.length > 0).join('\n\n'),
          }
        } catch (error) {
          return { handled: true, output: copy.gitDiffFailed(errorText(error)) }
        }
      }

      case '/export': {
        const records = (await deps.loop.call('history', {})) as unknown[]
        try {
          const result = (await deps.workspace.call('exportSession', { args: rest, records })) as {
            written: boolean
            reason?: string
            target: string
            count: number
          }
          return {
            handled: true,
            output: result.written
              ? copy.exported(result.count, result.target)
              : copy.exportExists(result.target),
          }
        } catch (error) {
          return { handled: true, output: errorText(error) }
        }
      }

      case '/outline': {
        const action = rest.split(/\s+/)[0] ?? 'list'
        const remainder = rest.slice(action.length).trim()
        if (rest.length === 0 || action === 'list') {
          const plans = (await deps.workspace.call('plansList', {})) as Array<{ name: string; at: number }>
          if (plans.length === 0) return { handled: true, output: copy.outlineNoPlans }
          return {
            handled: true,
            output: plans.map((e) => `${new Date(e.at).toISOString()}  ${e.name}`).join('\n'),
          }
        }
        if (action === 'show') {
          if (remainder.length === 0) return { handled: true, output: copy.outlineShowUsage }
          const res = (await deps.workspace.call('planRead', { name: remainder, language })) as {
            content: string | null
          }
          return { handled: true, output: res.content ?? copy.outlineNoPlan(remainder) }
        }
        if (action === 'save') {
          const name = remainder.split(/\s+/)[0] ?? ''
          if (name.length === 0) return { handled: true, output: copy.outlineSaveUsage }
          const inline = remainder.slice(name.length).trim()
          const content = inline.length > 0 ? inline : lastAnswer
          if (content.length === 0) return { handled: true, output: copy.outlineNoAnswer }
          await deps.workspace.call('planSave', { name, content, language })
          return { handled: true, output: copy.outlineSaved(name) }
        }
        if (action === 'delete') {
          if (remainder.length === 0) return { handled: true, output: copy.outlineDeleteUsage }
          const res = (await deps.workspace.call('planDelete', { name: remainder, language })) as {
            deleted: boolean
          }
          return {
            handled: true,
            output: res.deleted ? copy.outlineDeleted(remainder) : copy.outlineNoPlan(remainder),
          }
        }
        return { handled: true, output: copy.outlineUnknown(action) }
      }

      case '/models':
      case '/model': {
        try {
          const sessionRes = (await deps.modelProfiles.call('sessionCommand', {
            rest,
            language,
          })) as { handled: boolean; output: string }
          if (sessionRes.handled) return { handled: true, output: sessionRes.output }

          const state = (await deps.modelProfiles.call('state', {})) as {
            active: { provider: string; baseUrl: string; apiKey: string; model: string; protocol: string }
            pinned: boolean
            availableProtocols?: readonly string[]
          }
          const current = profileText(state.active) || copy.unknown
          if (rest.length === 0) return { handled: true, output: copy.modelCurrent(current) }
          if (rest === 'protocol') return { handled: true, output: copy.modelProtocol(state.active.protocol) }
          if (state.pinned) return { handled: true, output: copy.modelPinned }

          if (rest.startsWith('protocol ')) {
            const value = rest.slice('protocol'.length).trim()
            const res = (await deps.modelProfiles.call('setProtocol', { protocol: value })) as {
              ok: boolean
              protocol?: string
              state?: { availableProtocols?: readonly string[] }
            }
            const available = res.state?.availableProtocols ?? state.availableProtocols
            return {
              handled: true,
              output: res.ok && res.protocol
                ? copy.modelProtocolSet(res.protocol)
                : copy.modelProtocolUnknown(value, available),
            }
          }

          const resolution = (await deps.modelProfiles.call('resolveQuery', { query: rest })) as {
            kind: 'profile' | 'provider' | 'ambiguous' | 'none'
            profile?: { provider: string; baseUrl: string; apiKey: string; model: string; protocol: string; verified: boolean }
            group?: { profiles: Array<{ provider: string; model: string }> }
            profiles?: Array<{ provider: string; model: string }>
          }
          if (resolution.kind === 'profile' && resolution.profile) {
            await deps.modelProfiles.call('activate', { profile: resolution.profile, language })
            return { handled: true, output: copy.modelSet(profileText(resolution.profile)) }
          }
          if (resolution.kind === 'provider' && resolution.group) {
            return { handled: true, output: resolution.group.profiles.map(profileText).join('\n') }
          }
          if (resolution.kind === 'ambiguous' && resolution.profiles) {
            return { handled: true, output: resolution.profiles.map(profileText).join('\n') }
          }
          if (state.active.baseUrl.length === 0 || state.active.provider.length === 0) {
            return { handled: true, output: copy.modelNotConfigured }
          }
          const next = { ...state.active, model: rest, verified: false }
          await deps.modelProfiles.call('saveAndActivate', { profile: next, language })
          return { handled: true, output: copy.modelSet(profileText(next)) }
        } catch (error) {
          return { handled: true, output: errorText(error) }
        }
      }

      case '/provider': {
        if (rest.length === 0) return { handled: true, output: copy.interactiveOnly('/provider') }
        const state = (await deps.modelProfiles.call('state', {})) as {
          groups: Array<{ name: string; baseUrl: string; profiles: unknown[] }>
          pinned: boolean
        }
        if (state.pinned) return { handled: true, output: copy.modelPinned }
        const group = state.groups.find((g) => g.name.toLowerCase() === rest.toLowerCase())
        return {
          handled: true,
          output: group
            ? copy.providerSummary(group.profiles.length, group.baseUrl)
            : copy.providerUnknown(rest),
        }
      }

      case '/market': {
        const action = rest.split(/\s+/)[0] ?? 'list'
        const remainder = rest.slice(action.length).trim()
        if (rest.length === 0 || action === 'list') {
          const installed = (await deps.market.call('list', {})) as Array<{ name: string; version: string }>
          return {
            handled: true,
            output: installed.length === 0
              ? copy.marketNone
              : installed.map((p) => `${p.name}@${p.version}`).join('\n'),
          }
        }
        if (action === 'install') {
          const trust = /\s--trust$/.test(remainder)
          const source = remainder.replace(/\s--trust$/, '').trim()
          if (source.length === 0) return { handled: true, output: copy.marketInstallUsage }
          try {
            const res = (await deps.market.call('install', { source, trust, language })) as {
              name: string
              loaded: boolean
              loadError?: string
            }
            return {
              handled: true,
              output: res.loaded
                ? copy.marketInstalled(res.name)
                : copy.marketInstalledLoadFailed(res.name, res.loadError ?? ''),
            }
          } catch (error) {
            return { handled: true, output: errorText(error) }
          }
        }
        if (action === 'reload') {
          if (remainder.length === 0) return { handled: true, output: copy.marketReloadUsage }
          try {
            const res = (await deps.market.call('reload', { name: remainder })) as {
              name: string
              dependents: unknown[]
            }
            return {
              handled: true,
              output: res.dependents.length === 0
                ? copy.marketReloaded(res.name)
                : copy.marketReloadedDependents(res.name, res.dependents.length),
            }
          } catch (error) {
            return { handled: true, output: copy.marketReloadFailed(remainder, errorText(error)) }
          }
        }
        if (action === 'remove') {
          const force = /\s--force$/.test(remainder)
          const stripped = remainder.replace(/\s--force$/, '')
          const trust = /\s--trust$/.test(stripped)
          const name = stripped.replace(/\s--trust$/, '').trim()
          if (name.length === 0) return { handled: true, output: copy.marketRemoveUsage }
          if (!trust) return { handled: true, output: copy.marketRemoveTrust }
          try {
            const res = (await deps.market.call('remove', {
              name,
              trust,
              force: force || forceDanger,
              language,
            })) as { status: 'blocked' | 'removed' | 'removed-running'; dependents?: Array<{ plugin: string; capability: string }> }
            if (res.status === 'blocked') {
              const depsList = res.dependents ?? []
              return {
                handled: true,
                marketBlocked: { name, dependents: depsList },
                output: copy.marketRemoveBlocked(
                  name,
                  depsList.map((d) => `${d.plugin}(${d.capability})`).join(copy.listSeparator),
                ),
              }
            }
            return {
              handled: true,
              output: res.status === 'removed' ? copy.marketRemoved(name) : copy.marketRemovedRunning(name),
            }
          } catch (error) {
            return { handled: true, output: copy.marketRemoveFailed(name, errorText(error)) }
          }
        }
        return { handled: true, output: copy.marketUnknown(action) }
      }

      case '/skills': {
        const action = rest.split(/\s+/)[0] ?? ''
        const name = rest.slice(action.length).trim()
        const list = (await deps.loop.call('skills', {})) as Array<{
          name?: unknown
          description?: unknown
          body?: unknown
          enabled?: unknown
        }>
        const entries = Array.isArray(list) ? list : []
        if (rest.length === 0 || action === 'list') {
          if (entries.length === 0) {
            return { handled: true, output: copy.noSkills(path.join(xationHome(), 'skills')) }
          }
          return {
            handled: true,
            output: [
              copy.skillsTitle,
              ...entries.map((entry) => {
                const enabled = entry.enabled !== false
                return `  ${enabled ? '✓' : '✗'} ${String(entry.name ?? '')}  ${String(entry.description ?? '')}  (${enabled ? copy.skillEnabled : copy.skillDisabled})`
              }),
            ].join('\n'),
          }
        }
        if (action === 'show') {
          const entry = entries.find((item) => String(item.name ?? '') === name)
          if (!entry) return { handled: true, output: copy.skillMissing(name) }
          const enabled = entry.enabled !== false
          return {
            handled: true,
            output: [
              `${String(entry.name ?? '')} · ${enabled ? copy.skillEnabled : copy.skillDisabled}`,
              String(entry.description ?? ''),
              '',
              String(entry.body ?? ''),
            ].join('\n'),
          }
        }
        if (action === 'enable' || action === 'disable') {
          if (!entries.some((item) => String(item.name ?? '') === name)) {
            return { handled: true, output: copy.skillMissing(name) }
          }
          const enabled = action === 'enable'
          const result = (await deps.loop.call('setSkillEnabled', { name, enabled })) as { updated?: unknown }
          return {
            handled: true,
            output: result.updated === true ? copy.skillUpdated(name, enabled) : copy.skillMissing(name),
          }
        }
        return { handled: true, output: copy.skillUsage }
      }

      case '/hooks': {
        const action = rest.split(/\s+/)[0] ?? ''
        const id = rest.slice(action.length).trim()
        const info = (await deps.loop.call('hooks', {})) as {
          entries?: Array<{ id?: unknown; event?: unknown; matcher?: unknown; command?: unknown; enabled?: unknown }>
          warnings?: string[]
        } | null
        const entries = Array.isArray(info?.entries) ? info.entries : []
        const warnings = Array.isArray(info?.warnings) ? info.warnings : []
        if (rest.length === 0 || action === 'list') {
          if (entries.length === 0 && warnings.length === 0) return { handled: true, output: copy.noHooks }
          const lines = [
            copy.hooksTitle,
            ...entries.map((entry) => {
              const enabled = entry.enabled !== false
              const matcher = typeof entry.matcher === 'string' && entry.matcher.length > 0 ? ` [${entry.matcher}]` : ''
              return `  ${String(entry.id ?? '')} ${enabled ? '✓' : '✗'} ${String(entry.event ?? '')}${matcher}  ${String(entry.command ?? '')}  (${enabled ? copy.hookEnabled : copy.hookDisabled})`
            }),
          ]
          if (warnings.length > 0) lines.push('', copy.hooksWarning(warnings.join(copy.clause)))
          return { handled: true, output: lines.join('\n') }
        }
        if (action === 'show') {
          const entry = entries.find((item) => String(item.id ?? '') === id)
          if (!entry) return { handled: true, output: copy.hookMissing(id) }
          return {
            handled: true,
            output: copy.hookDetail(
              String(entry.event ?? ''),
              typeof entry.matcher === 'string' ? entry.matcher : '',
              String(entry.command ?? ''),
              entry.enabled !== false,
            ),
          }
        }
        if (action === 'enable' || action === 'disable') {
          if (id.length === 0) return { handled: true, output: copy.hookUsage }
          if (!entries.some((item) => String(item.id ?? '') === id)) {
            return { handled: true, output: copy.hookMissing(id) }
          }
          const enabled = action === 'enable'
          const result = (await deps.loop.call('setHookEnabled', { id, enabled })) as { updated?: unknown }
          return {
            handled: true,
            output: result.updated === true ? copy.hookUpdated(id, enabled) : copy.hookMissing(id),
          }
        }
        return { handled: true, output: copy.hookUsage }
      }

      case '/agents': {
        const action = rest.split(/\s+/)[0] ?? 'list'
        const remainder = rest.slice(action.length).trim()
        const service = deps.subagent
        if (rest.length === 0 || action === 'list') {
          if (!service) return { handled: true, output: copy.agentsNone }
          const sections: string[] = []
          try {
            const roles = (await service.call('managedAgents', {})) as Array<{
              name?: unknown
              description?: unknown
              scope?: unknown
              model?: unknown
              tools?: unknown
              maxSteps?: unknown
            }>
            if (Array.isArray(roles) && roles.length > 0) {
              sections.push(
                ...roles.map((r) => {
                  const meta = [
                    String(r.scope ?? 'user'),
                    typeof r.model === 'string' && r.model.length > 0 ? `model=${r.model}` : '',
                    typeof r.maxSteps === 'number' && r.maxSteps > 0 ? `maxSteps=${r.maxSteps}` : '',
                    Array.isArray(r.tools) && r.tools.length > 0 ? `tools=${r.tools.join(',')}` : '',
                  ]
                    .filter((part) => part.length > 0)
                    .join(' · ')
                  return `- ${String(r.name ?? '')} [${meta}]: ${String(r.description ?? '')}`
                }),
              )
            }
          } catch {
            // Older subagent plugin without managedAgents RPC still shows active tasks
          }
          const agents = (await service.call('agents', {})) as Array<{
            id?: unknown
            name?: unknown
            status?: unknown
            steps?: unknown
            task?: unknown
          }>
          const taskLines =
            Array.isArray(agents) && agents.length > 0
              ? agents.map((a, i) =>
                  copy.agentEntry(
                    i + 1,
                    String(a.id ?? ''),
                    String(a.name ?? ''),
                    String(a.status ?? ''),
                    Number(a.steps ?? 0),
                    String(a.task ?? ''),
                  ),
                )
              : []
          if (sections.length === 0 && taskLines.length === 0) {
            return { handled: true, output: copy.agentsNone }
          }
          const outputLines: string[] = [copy.agentsTitle]
          if (sections.length > 0) outputLines.push(...sections)
          if (taskLines.length > 0) {
            if (sections.length > 0) outputLines.push('')
            outputLines.push(...taskLines)
          }
          return { handled: true, output: outputLines.join('\n') }
        }
        if (action === 'cancel') {
          if (remainder.length === 0) return { handled: true, output: copy.agentCancelUsage }
          if (!service) return { handled: true, output: copy.agentCancelFailed('subagent plugin is not available') }
          try {
            const result = (await service.call('cancelAgent', { id: remainder })) as { cancelled?: unknown }
            const count = Number(result.cancelled ?? 0)
            return {
              handled: true,
              output: count > 0 || remainder === 'all' ? copy.agentCancelled(count) : copy.agentAlreadyEnded(remainder),
            }
          } catch (error) {
            return { handled: true, output: copy.agentCancelFailed(errorText(error)) }
          }
        }
        return { handled: true, output: copy.agentCancelUsage }
      }

      case '/tasks':
        return execute({ ...input, text: '/job list' })

      case '/job': {
        if (!deps.jobs) return { handled: true, output: copy.jobMissing }
        const action = rest.split(/\s+/)[0] ?? 'list'
        const remainder = rest.slice(action.length).trim()
        if (rest.length === 0 || action === 'list') {
          const running = (await deps.jobs.call('list', {})) as Array<{
            id: string
            command: string
            status: string
          }>
          return {
            handled: true,
            output: running.length === 0
              ? copy.jobNone
              : running.map((j) => `${j.id}  ${j.status}  ${j.command}`).join('\n'),
          }
        }
        if (action === 'start') {
          if (remainder.length === 0) return { handled: true, output: copy.jobStartUsage }
          const started = (await deps.jobs.call('start', { command: remainder })) as { id: string }
          return { handled: true, output: copy.jobStarted(started.id) }
        }
        if (action === 'logs') {
          if (remainder.length === 0) return { handled: true, output: copy.jobLogsUsage }
          const out = (await deps.jobs.call('logs', { id: remainder })) as { stdout: string; stderr: string }
          return {
            handled: true,
            output: [`stdout${copy.labelSeparator}\n${out.stdout || copy.empty}`, `stderr${copy.labelSeparator}\n${out.stderr || copy.empty}`].join('\n'),
          }
        }
        if (action === 'stop') {
          if (remainder.length === 0) return { handled: true, output: copy.jobStopUsage }
          const stopped = Boolean(await deps.jobs.call('stop', { id: remainder }))
          return {
            handled: true,
            output: stopped ? copy.jobStopped(remainder) : copy.jobAlreadyEnded(remainder),
          }
        }
        return { handled: true, output: copy.jobUnknown(action) }
      }

      case '/permissions': {
        const info = (await deps.policy.call('permissions', {})) as {
          rules: { allow: string[]; ask: string[]; deny: string[] }
          warnings: string[]
        }
        const lines = [
          `allow${copy.labelSeparator}${info.rules.allow.join(', ') || copy.permissionsEmpty}`,
          `ask${copy.labelSeparator}${info.rules.ask.join(', ') || copy.permissionsEmpty}`,
          `deny${copy.labelSeparator}${info.rules.deny.join(', ') || copy.permissionsEmpty}`,
        ]
        if (info.warnings.length > 0) {
          lines.push(copy.permissionsWarnings(info.warnings.join(copy.clause)))
        }
        return { handled: true, output: lines.join('\n') }
      }

      case '/ls':
        return {
          handled: true,
          output: String(await deps.tools.call('call', { name: 'list', args: { path: rest.length > 0 ? rest : '.' } })),
        }

      case '/read':
        if (rest.length === 0) return { handled: true, output: copy.readUsage }
        return {
          handled: true,
          output: String(await deps.tools.call('call', { name: 'read', args: { path: rest } })),
        }

      case '/undo':
        return {
          handled: true,
          output: String(await deps.tools.call('call', { name: 'rewind', args: rest.length > 0 ? { path: rest } : {} })),
        }

      case '/context': {
        let window = 0
        try {
          const info = (await deps.model.call('describe', {})) as { contextWindow?: unknown } | null
          if (info !== null && typeof info.contextWindow === 'number') {
            window = Math.max(0, Math.floor(info.contextWindow))
          }
        } catch {
          // 模型未实现 describe 时按未知窗口显示
        }
        const total = sessionInput + sessionOutput
        return {
          handled: true,
          output: window > 0
            ? copy.contextWithWindow(sessionInput, sessionOutput, total, window)
            : copy.contextWithoutWindow(sessionInput, sessionOutput, total),
        }
      }

      case '/cost':
        return { handled: true, output: copy.costUsage(sessionInput, sessionOutput) }

      default:
        return { handled: false, output: '' }
    }
  }

  return { execute }
}
