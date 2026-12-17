import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { xationHome } from '../../sdk/src/index.ts'
import type { TuiLanguage } from '../../tui/src/index.ts'
import { terminalCopy } from './copy.ts'
import { UserFacingError } from './message.ts'

export interface PlanInfo {
  readonly name: string
  readonly at: number
}

export function planDirectory(): string {
  return process.env['XATION_PLAN_DIR'] ?? path.join(xationHome(), 'plans')
}

function planFile(name: string, directory: string, language: TuiLanguage): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) {
    throw new UserFacingError(terminalCopy(language).plans.invalidName(name))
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

  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => {
      const file = path.join(directory, entry.name)
      return { name: entry.name.slice(0, -3), at: fs.statSync(file).mtimeMs }
    })
    .sort((left, right) => right.at - left.at)
}

export function readPlan(
  name: string,
  directory: string = planDirectory(),
  language: TuiLanguage = 'en',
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
  language: TuiLanguage = 'en',
): string {
  const file = planFile(name, directory, language)
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(file, `${content.trim()}\n`, 'utf8')
  return file
}

export function deletePlan(
  name: string,
  directory: string = planDirectory(),
  language: TuiLanguage = 'en',
): boolean {
  const file = planFile(name, directory, language)
  if (!fs.existsSync(file)) return false
  fs.rmSync(file, { force: true })
  return true
}
