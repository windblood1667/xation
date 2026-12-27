import fs from 'node:fs'
import path from 'node:path'
import { xationHome } from '../../sdk/src/index.ts'

export interface ExtensionState {
  readonly skills: Readonly<Record<string, boolean>>
  readonly hooks: Readonly<Record<string, boolean>>
}

export function extensionStateFile(): string {
  const override = process.env['XATION_EXTENSIONS_STATE']
  if (override !== undefined && override.length > 0) return override
  return path.join(xationHome(), 'extensions-state.json')
}

function booleanMap(value: unknown): Record<string, boolean> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
  const result: Record<string, boolean> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key.length > 0 && typeof entry === 'boolean') result[key] = entry
  }
  return result
}

export function loadExtensionState(file = extensionStateFile()): ExtensionState {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { skills: {}, hooks: {} }
    }
    const record = parsed as Record<string, unknown>
    return {
      skills: booleanMap(record['skills']),
      hooks: booleanMap(record['hooks']),
    }
  } catch {
    // 没有状态文件或文件损坏时，所有扩展保持启用
    return { skills: {}, hooks: {} }
  }
}

export function saveExtensionState(state: ExtensionState, file = extensionStateFile()): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  fs.renameSync(temporary, file)
}

export function setExtensionEnabled(
  state: ExtensionState,
  kind: 'skills' | 'hooks',
  key: string,
  enabled: boolean,
): ExtensionState {
  return {
    skills: kind === 'skills' ? { ...state.skills, [key]: enabled } : state.skills,
    hooks: kind === 'hooks' ? { ...state.hooks, [key]: enabled } : state.hooks,
  }
}
