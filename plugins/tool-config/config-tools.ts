import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'
import type { ToolCall, ToolDescriptor, Tools } from './contracts/tool/types.ts'

export class ConfigToolError extends Error {
  readonly kind = 'config-tool'
  constructor(message: string) {
    super(message)
    this.name = 'ConfigToolError'
  }
}

export interface ConfigClient {
  call(method: string, payload: unknown): Promise<unknown>
}

export interface ConfigToolsOptions {
  readonly home?: string
  readonly settings?: ConfigClient | undefined
  readonly events?: ConfigClient | undefined
  readonly market?: ConfigClient | undefined
}

const STATUS_LINE_KEYS = new Set(['cwd', 'context', 'effort', 'tokens', 'model'])
const THEME_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
const BACKUP_ID = /^[0-9]{13}-[a-z0-9]{4,12}$/
const MAX_BACKUPS = 20

const FORBIDDEN_KEY_PATTERN = /(apikey|api_key|secret|token|password|credential|passphrase)/i
const FORBIDDEN_KEY_PREFIXES = ['trust.', 'permissions.', 'approver.apiKey', 'recap.apiKey']

const TUI_EDITABLE_KEYS = new Set([
  'theme',
  'language',
  'spacing',
  'banner',
  'prompt',
  'workingFormat',
  'workedFormat',
  'suggestionWidth',
  'suggestionLimit',
  'panelHeight',
  'scrollbar',
  'notify',
  'copyOnSelect',
  'scrollOnSend',
  'themeFile',
  'bindings',
  'statusLine',
])

const COLOR_KEYS = new Set([
  'paper',
  'ink',
  'accent',
  'dim',
  'bold',
  'cyan',
  'green',
  'yellow',
  'blue',
  'magenta',
  'red',
  'gray',
  'orange',
  'greencyan',
  'purple',
  'sky',
  'highlight',
  'splash',
  'muted',
  'faint',
  'reversed',
  'surface',
  'surfaceStrong',
  'cell1',
  'cell2',
  'cell3',
  'cell4',
])

const BACKGROUND_KEYS = new Set([
  'paper',
  'surface',
  'surfaceStrong',
  'cell1',
  'cell2',
  'cell3',
  'cell4',
])

const DESCRIPTORS: readonly ToolDescriptor[] = [
  {
    name: 'config_read',
    kind: 'read',
    description:
      'Read current xation configuration (settings, tui.json, statusLine, themes, installed plugins, or rollback backups). Secrets are redacted.',
    parameters: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          enum: ['all', 'settings', 'tui', 'statusline', 'themes', 'theme', 'plugins', 'backups'],
          description: 'What to inspect',
        },
        name: {
          type: 'string',
          description: 'Theme name when target is "theme"',
        },
      },
      required: ['target'],
    },
  },
  {
    name: 'config_configure',
    kind: 'execute',
    description:
      'Propose and apply a validated change to xation settings, tui.json, statusLine, or a user theme file. Always requires user approval with a live preview. Automatically backs up before writing and hot-refreshes the terminal. Cannot modify API keys, trust, or permission rules.',
    parameters: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          enum: ['settings', 'tui', 'statusline', 'theme'],
          description: 'Configuration area to change',
        },
        reason: {
          type: 'string',
          description: 'Short explanation shown to the user in the approval preview',
        },
        changes: {
          type: 'object',
          description:
            'For statusline: { items: string[], separator?: string, showMode?: boolean }. For theme: { name: string, colors?: Record<string, string>, root?: object, palette?: string }. For tui/settings: key-value patch object.',
        },
      },
      required: ['target', 'reason', 'changes'],
    },
  },
  {
    name: 'config_rollback',
    kind: 'execute',
    description:
      'Roll back xation configuration to the most recent backup (or a specific backupId from config_read target="backups"). Requires user approval.',
    parameters: {
      type: 'object',
      properties: {
        reason: {
          type: 'string',
          description: 'Why you are rolling back',
        },
        backupId: {
          type: 'string',
          description: 'Optional backup ID; omit to restore the latest backup',
        },
      },
      required: ['reason'],
    },
  },
  {
    name: 'plugin_manage',
    kind: 'execute',
    description:
      'Ask xation to install (from a local directory or git URL), hot reload, or remove a plugin via the market capability. Always requires user approval.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['install', 'reload', 'remove'],
          description: 'Plugin lifecycle action',
        },
        reason: {
          type: 'string',
          description: 'Short explanation shown in the approval dialog',
        },
        source: {
          type: 'string',
          description: 'Local folder path or git URL (required for install)',
        },
        name: {
          type: 'string',
          description: 'Plugin name (required for reload and remove)',
        },
      },
      required: ['action', 'reason'],
    },
  },
]

interface BackupRecord {
  readonly id: string
  readonly createdAt: string
  readonly target: string
  readonly reason: string
  readonly file: string
  readonly existed: boolean
  readonly content: string | null
  readonly settingsPatch?: Readonly<Record<string, string | null>>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isForbiddenKey(key: string): boolean {
  if (FORBIDDEN_KEY_PATTERN.test(key)) return true
  return FORBIDDEN_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))
}

function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactValue)
  if (isRecord(value)) return redactRecord(value)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed)
        if (Array.isArray(parsed) || isRecord(parsed)) {
          return JSON.stringify(redactValue(parsed))
        }
      } catch {
        // 普通字符串恰好以 { 或 [ 开头时保持原样
      }
    }
  }
  return value
}

function redactRecord(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record)) {
    if (isForbiddenKey(key)) {
      out[key] = value === '' || value === undefined || value === null ? '' : '[REDACTED]'
    } else {
      out[key] = redactValue(value)
    }
  }
  return out
}

function readJsonObject(file: string): Record<string, unknown> {
  if (!fs.existsSync(file)) return {}
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    return isRecord(parsed) ? parsed : {}
  } catch {
    // 配置文件损坏时按空对象读取，后续写入会保留备份
    return {}
  }
}

function writeJsonAtomic(file: string, data: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  fs.renameSync(temp, file)
}

function backupDirOf(home: string): string {
  return path.join(home, 'config-backups')
}

function makeBackupId(): string {
  return `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
}

function saveBackup(home: string, record: Omit<BackupRecord, 'id' | 'createdAt'>): string {
  const dir = backupDirOf(home)
  fs.mkdirSync(dir, { recursive: true })
  const id = makeBackupId()
  const full: BackupRecord = {
    id,
    createdAt: new Date().toISOString(),
    ...record,
  }
  fs.writeFileSync(path.join(dir, `${id}.json`), `${JSON.stringify(full, null, 2)}\n`, 'utf8')
  pruneBackups(dir)
  return id
}

function pruneBackups(dir: string): void {
  try {
    const entries = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .sort()
    const excess = entries.length - MAX_BACKUPS
    for (let i = 0; i < excess; i += 1) {
      const name = entries[i]
      if (name !== undefined) fs.rmSync(path.join(dir, name), { force: true })
    }
  } catch {
    // 清理旧备份失败不影响本次配置生效
  }
}

function listBackups(home: string): BackupRecord[] {
  const dir = backupDirOf(home)
  if (!fs.existsSync(dir)) return []
  const items: BackupRecord[] = []
  for (const name of fs.readdirSync(dir).filter((entry) => entry.endsWith('.json')).sort().reverse()) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
      if (isRecord(parsed) && typeof parsed['id'] === 'string' && typeof parsed['file'] === 'string') {
        items.push(parsed as unknown as BackupRecord)
      }
    } catch {
      // 跳过损坏的备份记录，继续展示其余可恢复项
    }
  }
  return items
}

function validateStatusLine(changes: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (changes['items'] !== undefined) {
    if (
      !Array.isArray(changes['items']) ||
      !changes['items'].every((entry): entry is string => typeof entry === 'string' && STATUS_LINE_KEYS.has(entry))
    ) {
      throw new ConfigToolError(
        'tool-config 拒绝修改 statusLine.items：只允许 cwd、context、effort、tokens、model',
      )
    }
    out['items'] = [...new Set(changes['items'])]
  }
  if (changes['separator'] !== undefined) {
    if (
      typeof changes['separator'] !== 'string' ||
      changes['separator'].length > 8 ||
      /[\u0000-\u001f\u007f]/.test(changes['separator'])
    ) {
      throw new ConfigToolError(
        'tool-config 拒绝修改 statusLine.separator：必须是长度 ≤ 8 且无控制字符的字符串" · " 或 " | "',
      )
    }
    out['separator'] = changes['separator']
  }
  if (changes['showMode'] !== undefined) {
    if (typeof changes['showMode'] !== 'boolean') {
      throw new ConfigToolError(
        'tool-config 拒绝修改 statusLine.showMode：必须是布尔值',
      )
    }
    out['showMode'] = changes['showMode']
  }
  if (Object.keys(out).length === 0) {
    throw new ConfigToolError(
      'tool-config 没有收到任何有效的 statusLine 字段',
    )
  }
  return out
}

function normalizeThemeColors(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) {
    throw new ConfigToolError(
      'tool-config 拒绝修改主题 colors：必须是对象"#a5a8ff", ... }',
    )
  }
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!COLOR_KEYS.has(key)) {
      throw new ConfigToolError(
        `tool-config 不认识主题颜色键 "${key}"`,
      )
    }
    if (typeof value !== 'string') {
      throw new ConfigToolError(
        `tool-config 要求主题颜色 "${key}" 为字符串`,
      )
    }
    if (/^#[0-9a-fA-F]{6}$/.test(value)) {
      out[key] = value
      continue
    }
    if (/^[0-9;]+$/.test(value)) {
      if (BACKGROUND_KEYS.has(key) && !value.startsWith('48')) {
        throw new ConfigToolError(
          `tool-config 要求背景色 "${key}" 使用 #RRGGBB 或以 48 开头的 ANSI 色码`,
        )
      }
      out[key] = value
      continue
    }
    throw new ConfigToolError(
      `tool-config 拒绝非法颜色值 "${key}=${value}"`,
    )
  }
  return out
}

function listThemesInDir(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -5))
    .sort()
}

function listThemeNames(home: string): string[] {
  return listThemesInDir(path.join(home, 'themes'))
}

function bundledThemeDir(home: string): string | null {
  const candidates = [
    path.join(home, 'plugins', 'channel-terminal', 'themes'),
    path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'channel-terminal', 'themes'),
  ]
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir
  }
  return null
}

function listBundledThemeNames(home: string): string[] {
  const dir = bundledThemeDir(home)
  return dir === null ? [] : listThemesInDir(dir)
}

export function createConfigTools(options: ConfigToolsOptions = {}): Tools {
  const home = path.resolve(options.home ?? xationHome())

  async function publishChanged(target: string, extra: Record<string, unknown> = {}): Promise<void> {
    if (options.events === undefined) return
    try {
      await options.events.call('publish', {
        topic: 'config.changed',
        payload: { target, ...extra },
      })
    } catch {
      // 事件总线不可用时配置已落盘，不影响返回结果
    }
  }

  async function handleRead(args: Record<string, unknown>): Promise<string> {
    const target = typeof args['target'] === 'string' ? args['target'] : ''
    const tuiFile = path.join(home, 'tui.json')

    if (target === 'tui') {
      return JSON.stringify(redactRecord(readJsonObject(tuiFile)), null, 2)
    }
    if (target === 'statusline') {
      const tui = readJsonObject(tuiFile)
      const current = isRecord(tui['statusLine'])
        ? tui['statusLine']
        : {
            items: ['cwd', 'context', 'effort', 'tokens', 'model'],
            separator: ' · ',
            showMode: true,
          }
      return JSON.stringify(current, null, 2)
    }
    if (target === 'settings') {
      if (options.settings !== undefined) {
        const all = (await options.settings.call('all', {})) as Record<string, unknown>
        return JSON.stringify(redactRecord(isRecord(all) ? all : {}), null, 2)
      }
      return JSON.stringify(redactRecord(readJsonObject(path.join(home, 'settings.json'))), null, 2)
    }
    if (target === 'themes') {
      return JSON.stringify(
        { bundledThemes: listBundledThemeNames(home), userThemes: listThemeNames(home) },
        null,
        2,
      )
    }
    if (target === 'theme') {
      const name = typeof args['name'] === 'string' ? args['name'] : ''
      if (!THEME_NAME.test(name)) {
        throw new ConfigToolError('tool-config 拒绝读取主题：主题名不合法')
      }
      const userThemeFile = path.join(home, 'themes', `${name}.json`)
      if (fs.existsSync(userThemeFile)) {
        return fs.readFileSync(userThemeFile, 'utf8')
      }
      const bundledDir = bundledThemeDir(home)
      const bundledFile = bundledDir === null ? null : path.join(bundledDir, `${name}.json`)
      if (bundledFile !== null && fs.existsSync(bundledFile)) {
        return fs.readFileSync(bundledFile, 'utf8')
      }
      throw new ConfigToolError(`tool-config 未找到主题 "${name}"`)
    }
    if (target === 'plugins') {
      if (options.market === undefined) {
        throw new ConfigToolError('tool-config 当前没有连接到市场能力')
      }
      const listed = await options.market.call('list', {})
      return JSON.stringify(listed, null, 2)
    }
    if (target === 'backups') {
      const summary = listBackups(home).map((item) => ({
        id: item.id,
        createdAt: item.createdAt,
        target: item.target,
        reason: item.reason,
        file: path.basename(item.file),
      }))
      return JSON.stringify(summary, null, 2)
    }
    if (target === 'all') {
      const settingsObj = options.settings !== undefined
        ? ((await options.settings.call('all', {})) as Record<string, unknown>)
        : readJsonObject(path.join(home, 'settings.json'))
      const tui = readJsonObject(tuiFile)
      return JSON.stringify(
        {
          settings: redactRecord(isRecord(settingsObj) ? settingsObj : {}),
          tui: redactRecord(tui),
          bundledThemes: listBundledThemeNames(home),
          userThemes: listThemeNames(home),
          backups: listBackups(home).slice(0, 5).map((item) => ({
            id: item.id,
            target: item.target,
            reason: item.reason,
            createdAt: item.createdAt,
          })),
        },
        null,
        2,
      )
    }
    throw new ConfigToolError(
      `tool-config 不支持读取目标 "${target}"`,
    )
  }

  async function handleConfigure(args: Record<string, unknown>): Promise<string> {
    const target = typeof args['target'] === 'string' ? args['target'] : ''
    const reason = typeof args['reason'] === 'string' ? args['reason'].trim() : ''
    const changes = args['changes']

    if (reason.length === 0) {
      throw new ConfigToolError('tool-config 需要修改原因 reason')
    }
    if (!isRecord(changes)) {
      throw new ConfigToolError('tool-config 需要对象类型的 changes 参数')
    }

    const tuiFile = path.join(home, 'tui.json')

    if (target === 'statusline') {
      const nextPatch = validateStatusLine(changes)
      const existed = fs.existsSync(tuiFile)
      const beforeContent = existed ? fs.readFileSync(tuiFile, 'utf8') : null
      const current = readJsonObject(tuiFile)
      const prevStatusLine = isRecord(current['statusLine'])
        ? current['statusLine']
        : { items: ['cwd', 'context', 'effort', 'tokens', 'model'], separator: ' · ', showMode: true }
      const merged = { ...prevStatusLine, ...nextPatch }
      const backupId = saveBackup(home, {
        target: 'statusline',
        reason,
        file: tuiFile,
        existed,
        content: beforeContent,
      })
      writeJsonAtomic(tuiFile, { ...current, statusLine: merged })
      await publishChanged('statusline', { backupId })
      return `已更新状态栏配置（备份 ${backupId}）：${JSON.stringify(merged)}`
    }

    if (target === 'tui') {
      const patch: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(changes)) {
        if (isForbiddenKey(key)) {
          throw new ConfigToolError(`tool-config 禁止修改敏感键 "${key}"`)
        }
        if (!TUI_EDITABLE_KEYS.has(key)) {
          throw new ConfigToolError(`tool-config 不允许修改未知 tui.json 键 "${key}"`)
        }
        patch[key] = key === 'statusLine' && isRecord(value) ? validateStatusLine(value) : value
      }
      if (Object.keys(patch).length === 0) {
        throw new ConfigToolError('tool-config 没有收到任何可修改的 tui.json 字段')
      }
      const existed = fs.existsSync(tuiFile)
      const beforeContent = existed ? fs.readFileSync(tuiFile, 'utf8') : null
      const current = readJsonObject(tuiFile)
      const backupId = saveBackup(home, {
        target: 'tui',
        reason,
        file: tuiFile,
        existed,
        content: beforeContent,
      })
      writeJsonAtomic(tuiFile, { ...current, ...patch })
      await publishChanged('tui', { backupId, keys: Object.keys(patch) })
      return `已更新界面配置（备份 ${backupId}）：${Object.keys(patch).join(', ')}。部分按键绑定需重启后生效。`
    }

    if (target === 'settings') {
      const entries = Object.entries(changes)
      if (entries.length === 0) {
        throw new ConfigToolError('tool-config 没有收到任何要修改的 settings 键')
      }
      for (const [key] of entries) {
        if (isForbiddenKey(key)) {
          throw new ConfigToolError(
            `tool-config 禁止修改敏感或安全底线配置 "${key}"`,
          )
        }
      }
      const settingsFile = path.join(home, 'settings.json')
      const existed = fs.existsSync(settingsFile)
      const beforeContent = existed ? fs.readFileSync(settingsFile, 'utf8') : null
      const current = options.settings !== undefined
        ? ((await options.settings.call('all', {})) as Record<string, unknown>)
        : readJsonObject(settingsFile)
      const settingsPatch: Record<string, string | null> = {}
      for (const [key] of entries) {
        const prev = isRecord(current) ? current[key] : undefined
        settingsPatch[key] = typeof prev === 'string' ? prev : null
      }
      const backupId = saveBackup(home, {
        target: 'settings',
        reason,
        file: settingsFile,
        existed,
        content: beforeContent,
        settingsPatch,
      })
      if (options.settings !== undefined) {
        for (const [key, value] of entries) {
          await options.settings.call('set', { key, value: String(value) })
        }
      } else {
        const next: Record<string, unknown> = { ...current }
        for (const [key, value] of entries) {
          next[key] = String(value)
        }
        writeJsonAtomic(settingsFile, next)
      }
      await publishChanged('settings', { backupId, keys: entries.map(([key]) => key) })
      return `已更新行为设置（备份 ${backupId}）：${entries.map(([key]) => key).join(', ')}`
    }

    if (target === 'theme') {
      const name = typeof changes['name'] === 'string' ? changes['name'] : ''
      if (!THEME_NAME.test(name)) {
        throw new ConfigToolError(
          'tool-config 拒绝写入主题：主题名必须只包含小写字母、数字、点、下划线或连字符',
        )
      }
      const themeFile = path.join(home, 'themes', `${name}.json`)
      const existed = fs.existsSync(themeFile)
      const beforeContent = existed ? fs.readFileSync(themeFile, 'utf8') : null
      const existing = readJsonObject(themeFile)
      const nextTheme: Record<string, unknown> = {
        version: 1,
        name,
        ...existing,
      }
      if (changes['palette'] !== undefined) {
        if (typeof changes['palette'] !== 'string' || !THEME_NAME.test(changes['palette'])) {
          throw new ConfigToolError('tool-config 拒绝非法 palette 名称')
        }
        nextTheme['palette'] = changes['palette']
      }
      if (changes['colors'] !== undefined) {
        const normalized = normalizeThemeColors(changes['colors'])
        const prevColors = isRecord(existing['colors']) ? existing['colors'] : {}
        nextTheme['colors'] = { ...prevColors, ...normalized }
      }
      if (changes['root'] !== undefined) {
        if (!isRecord(changes['root'])) {
          throw new ConfigToolError('tool-config 拒绝非法主题布局 root：必须是对象')
        }
        nextTheme['root'] = changes['root']
      }
      const backupId = saveBackup(home, {
        target: 'theme',
        reason,
        file: themeFile,
        existed,
        content: beforeContent,
      })
      writeJsonAtomic(themeFile, nextTheme)
      if (changes['activate'] === true) {
        const currentTui = readJsonObject(tuiFile)
        writeJsonAtomic(tuiFile, { ...currentTui, theme: name })
      }
      await publishChanged('theme', { name, backupId, activated: changes['activate'] === true })
      return `已保存主题 "${name}"（备份 ${backupId}）${changes['activate'] === true ? '并已切换生效' : ''}。`
    }

    throw new ConfigToolError(
      `tool-config 不支持修改目标 "${target}"`,
    )
  }

  async function handleRollback(args: Record<string, unknown>): Promise<string> {
    const requested = typeof args['backupId'] === 'string' && args['backupId'].trim().length > 0
      ? args['backupId'].trim()
      : undefined
    if (requested !== undefined && !BACKUP_ID.test(requested)) {
      throw new ConfigToolError('tool-config 拒绝回滚：备份编号格式不合法"backups" 复制编号')
    }
    const backups = listBackups(home)
    const entry = requested === undefined
      ? backups[0]
      : backups.find((item) => item.id === requested)
    if (entry === undefined) {
      throw new ConfigToolError('tool-config 没有找到可回滚的备份')
    }

    const resolvedTarget = path.resolve(entry.file)
    const allowedRoot = `${home}${path.sep}`
    if (!resolvedTarget.startsWith(allowedRoot)) {
      throw new ConfigToolError('tool-config 拒绝回滚到用户数据目录之外')
    }

    if (entry.existed && entry.content !== null) {
      fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true })
      fs.writeFileSync(resolvedTarget, entry.content, 'utf8')
    } else if (!entry.existed && fs.existsSync(resolvedTarget)) {
      fs.rmSync(resolvedTarget, { force: true })
    }

    await publishChanged(entry.target, { rollback: entry.id })
    return `已回滚 ${entry.target} 到修改前状态（备份 ${entry.id}）。`
  }

  async function handlePluginManage(args: Record<string, unknown>): Promise<string> {
    if (options.market === undefined) {
      throw new ConfigToolError('tool-config 当前没有连接到市场能力')
    }
    const action = typeof args['action'] === 'string' ? args['action'] : ''
    if (action === 'install') {
      const source = typeof args['source'] === 'string' ? args['source'].trim() : ''
      if (source.length === 0) {
        throw new ConfigToolError('tool-config 安装插件需要 source 参数')
      }
      const result = await options.market.call('install', { source, trust: true })
      await publishChanged('plugins', { action: 'install', source })
      return JSON.stringify(result, null, 2)
    }
    if (action === 'reload') {
      const name = typeof args['name'] === 'string' ? args['name'].trim() : ''
      if (name.length === 0) {
        throw new ConfigToolError('tool-config 热重载插件需要 name 参数')
      }
      const result = await options.market.call('reload', { name })
      await publishChanged('plugins', { action: 'reload', name })
      return JSON.stringify(result, null, 2)
    }
    if (action === 'remove') {
      const name = typeof args['name'] === 'string' ? args['name'].trim() : ''
      if (name.length === 0) {
        throw new ConfigToolError('tool-config 卸载插件需要 name 参数')
      }
      const result = await options.market.call('remove', { name, trust: true, force: false })
      await publishChanged('plugins', { action: 'remove', name })
      return JSON.stringify(result, null, 2)
    }
    throw new ConfigToolError(
      `tool-config 不支持插件操作 "${action}"`,
    )
  }

  return {
    list: () => DESCRIPTORS,
    async call(call: ToolCall): Promise<string> {
      const args = isRecord(call.args) ? call.args : {}
      if (call.name === 'config_read') return handleRead(args)
      if (call.name === 'config_configure') return handleConfigure(args)
      if (call.name === 'config_rollback') return handleRollback(args)
      if (call.name === 'plugin_manage') return handlePluginManage(args)
      throw new ConfigToolError(
        `tool-config 不认识工具 "${call.name}"`,
      )
    },
  }
}
