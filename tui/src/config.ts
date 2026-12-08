import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { ViewMode } from './store.ts'

export function configPath(): string {
  return path.join(os.homedir(), '.xation', 'config.json')
}

export function readMode(file: string = configPath()): ViewMode {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { tui?: unknown }
    return parsed.tui === 'fullscreen' ? 'fullscreen' : 'inline'
  } catch {
    return 'inline'
  }
}

export function writeMode(mode: ViewMode, file: string = configPath()): void {
  let current: Record<string, unknown> = {}

  try {
    current = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  } catch {
    // 没有旧配置就从头写
  }

  fs.mkdirSync(path.dirname(file), { recursive: true })
  const stored = mode === 'inline' ? 'classic' : mode
  fs.writeFileSync(file, `${JSON.stringify({ ...current, tui: stored }, null, 2)}\n`, 'utf8')
}
