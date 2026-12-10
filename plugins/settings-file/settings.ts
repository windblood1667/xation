import fs from 'node:fs'
import path from 'node:path'

export type SettingKind = 'boolean' | 'choice' | 'text' | 'secret'

export interface SettingField {
  readonly key: string
  readonly label: string
  readonly kind: SettingKind
  readonly values?: readonly string[]
  readonly default?: string
}

export interface SettingGroup {
  readonly plugin: string
  readonly items: readonly SettingField[]
}

export interface Settings {
  all(): Record<string, string>
  get(input: { key: string }): string | null
  set(input: { key: string; value: string }): boolean
  register(input: { plugin: string; items: readonly SettingField[] }): boolean
  schema(): readonly SettingGroup[]
}

interface SchemaFile {
  readonly version: 1
  readonly groups: Record<string, readonly SettingField[]>
}

const KINDS = new Set<SettingKind>(['boolean', 'choice', 'text', 'secret'])
const KEY = /^[A-Za-z0-9._-]+$/

function cleanLabel(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim()
}

function isField(value: unknown): value is SettingField {
  if (value === null || typeof value !== 'object') return false
  const field = value as Record<string, unknown>
  if (typeof field['key'] !== 'string' || !KEY.test(field['key'])) return false
  if (typeof field['label'] !== 'string' || cleanLabel(field['label']).length === 0) return false
  if (typeof field['kind'] !== 'string' || !KINDS.has(field['kind'] as SettingKind)) return false
  if (field['values'] !== undefined) {
    if (!Array.isArray(field['values']) || field['values'].some((item) => typeof item !== 'string')) {
      return false
    }
  }
  if (field['kind'] === 'choice') {
    if (!Array.isArray(field['values']) || field['values'].length === 0) return false
  }
  if (field['default'] !== undefined && typeof field['default'] !== 'string') return false
  return true
}

export function createSettings(
  file: string,
  schemaFile: string = path.join(path.dirname(path.resolve(file)), 'settings-schema.json'),
): Settings {
  const target = path.resolve(file)
  const schemaTarget = path.resolve(schemaFile)

  function read(): Record<string, string> {
    try {
      return JSON.parse(fs.readFileSync(target, 'utf8')) as Record<string, string>
    } catch {
      return {}
    }
  }

  function readSchema(): SchemaFile {
    try {
      const parsed = JSON.parse(fs.readFileSync(schemaTarget, 'utf8')) as {
        groups?: unknown
      }
      if (parsed.groups === null || typeof parsed.groups !== 'object') {
        return { version: 1, groups: {} }
      }
      const groups: Record<string, readonly SettingField[]> = {}
      for (const [plugin, items] of Object.entries(parsed.groups as Record<string, unknown>)) {
        if (!Array.isArray(items) || !items.every(isField)) continue
        groups[plugin] = items
      }
      return { version: 1, groups }
    } catch {
      // 没有 schema 文件或文件损坏时，按“还没有插件注册配置”处理
      return { version: 1, groups: {} }
    }
  }

  function writeSchema(data: SchemaFile): void {
    fs.mkdirSync(path.dirname(schemaTarget), { recursive: true })
    fs.writeFileSync(schemaTarget, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  }

  return {
    all: read,

    get({ key }) {
      return read()[key] ?? null
    },

    set({ key, value }) {
      if (key.trim().length === 0) {
        throw new Error('设置键不能为空。下一步：用一个带点的名字，例如 model.baseUrl')
      }
      const data = read()
      data[key] = value
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
      return true
    },

    register({ plugin, items }) {
      const name = cleanLabel(plugin)
      if (name.length === 0 || !KEY.test(name)) {
        throw new Error('插件名不能为空，且只能包含字母、数字、点、下划线、连字符。下一步：用插件清单里的 name')
      }
      if (!Array.isArray(items)) {
        throw new Error('配置项必须是数组。下一步：提供 key、label、kind')
      }

      const keys = new Set<string>()
      const normalized = items.map((item) => {
        if (!isField(item)) {
          throw new Error(
            `配置项不合法：${JSON.stringify(item)}。下一步：key 用字母数字点下划线，kind 用 boolean/choice/text/secret`,
          )
        }
        if (keys.has(item.key)) {
          throw new Error(`配置键重复：${item.key}。下一步：同一插件内每个 key 只能注册一次`)
        }
        keys.add(item.key)
        return {
          key: item.key,
          label: cleanLabel(item.label),
          kind: item.kind,
          ...(item.values === undefined ? {} : { values: item.values }),
          ...(item.default === undefined ? {} : { default: item.default }),
        }
      })

      const data = readSchema()
      const groups = { ...data.groups }
      if (normalized.length === 0) delete groups[name]
      else groups[name] = normalized
      writeSchema({ version: 1, groups })
      return true
    },

    schema() {
      return Object.entries(readSchema().groups)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([plugin, items]) => ({ plugin, items }))
    },
  }
}
