import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'
import { workspaceCopy } from './copy.ts'
import type { WorkspaceLanguage } from './copy.ts'

export interface PlanInfo {
  readonly name: string
  readonly at: number
  readonly status: PlanStatus
}

export type PlanStatus = 'draft' | 'active' | 'done'

export interface PlanState {
  readonly name: string
  readonly status: PlanStatus
  readonly previousMode?: string
  readonly updatedAt: number
}

class PlanError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PlanError'
  }
}

export function planDirectory(): string {
  return process.env['XATION_PLAN_DIR'] ?? path.join(xationHome(), 'plans')
}

function stateFile(directory: string): string {
  return path.join(directory, 'state.json')
}

export function loadPlanState(directory: string = planDirectory()): PlanState | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile(directory), 'utf8')) as Partial<PlanState>
    if (
      typeof parsed.name !== 'string' ||
      (parsed.status !== 'draft' && parsed.status !== 'active' && parsed.status !== 'done') ||
      typeof parsed.updatedAt !== 'number'
    ) {
      return null
    }
    return {
      name: parsed.name,
      status: parsed.status,
      ...(typeof parsed.previousMode === 'string'
        ? { previousMode: parsed.previousMode }
        : {}),
      updatedAt: parsed.updatedAt,
    }
  } catch {
    // 状态文件缺失或损坏时按“没有活动计划”处理，不影响已有计划文件。
    return null
  }
}

export function savePlanState(
  state: PlanState,
  directory: string = planDirectory(),
): void {
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(stateFile(directory), `${JSON.stringify(state, null, 2)}\n`, 'utf8')
}

export function clearPlanState(directory: string = planDirectory()): void {
  fs.rmSync(stateFile(directory), { force: true })
}

function planFile(name: string, directory: string, language: WorkspaceLanguage): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) {
    throw new PlanError(workspaceCopy(language).plans.invalidName(name))
  }
  return path.join(directory, `${name}.md`)
}

export function listPlans(directory: string = planDirectory()): PlanInfo[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true })
  } catch {
    // 还没有计划目录
    return []
  }

  const active = loadPlanState(directory)
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => {
      const file = path.join(directory, entry.name)
      const name = entry.name.slice(0, -3)
      return {
        name,
        at: fs.statSync(file).mtimeMs,
        status: active?.name === name ? active.status : ('draft' as const),
      }
    })
    .sort((left, right) => right.at - left.at)
}

export function readPlan(
  name: string,
  directory: string = planDirectory(),
  language: WorkspaceLanguage = 'en',
): string | null {
  const file = planFile(name, directory, language)
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    // 计划不存在
    return null
  }
}

export function savePlan(
  name: string,
  content: string,
  directory: string = planDirectory(),
  language: WorkspaceLanguage = 'en',
): string {
  const file = planFile(name, directory, language)
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(file, `${content.trim()}\n`, 'utf8')
  return file
}

export function deletePlan(
  name: string,
  directory: string = planDirectory(),
  language: WorkspaceLanguage = 'en',
): boolean {
  const file = planFile(name, directory, language)
  if (!fs.existsSync(file)) return false
  fs.rmSync(file, { force: true })
  if (loadPlanState(directory)?.name === name) clearPlanState(directory)
  return true
}
