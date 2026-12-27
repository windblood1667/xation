import fs from 'node:fs'
import path from 'node:path'

export interface ExportRecord {
  readonly role: string
  readonly content: string
}

export interface ExportPlan {
  readonly target: string
  readonly force: boolean
  readonly explicit: boolean
  readonly exists: boolean
}

export interface ExportPlanOptions {
  readonly home: string
  readonly cwd: string
  readonly now?: Date
  readonly exists?: (target: string) => boolean
}

export function formatSessionExport(records: readonly ExportRecord[]): string {
  return `${records.map((record) => `[${record.role}]\n${record.content}`).join('\n\n')}\n`
}

export function uniquePath(target: string, exists: (candidate: string) => boolean): string {
  if (!exists(target)) return target
  const directory = path.dirname(target)
  const extension = path.extname(target)
  const name = path.basename(target, extension)
  for (let index = 1; index < 10_000; index++) {
    const candidate = path.join(directory, `${name}-${index}${extension}`)
    if (!exists(candidate)) return candidate
  }
  return path.join(directory, `${name}-${Date.now()}${extension}`)
}

export function planExport(rest: string, options: ExportPlanOptions): ExportPlan {
  const exists = options.exists ?? fs.existsSync
  let value = rest.trim()
  let force = false
  if (/(^|\s)--force(?=\s|$)/.test(value)) {
    force = true
    value = value.replace(/(^|\s)--force(?=\s|$)/g, ' ').trim()
  }

  if (value.length === 0) {
    const now = options.now ?? new Date()
    const stamp = now.toISOString().replace(/[:.]/g, '-')
    const directory = path.join(options.home, 'exports')
    const target = uniquePath(path.join(directory, `session-${stamp}.txt`), exists)
    return { target, force, explicit: false, exists: exists(target) }
  }

  const target = path.resolve(options.cwd, value)
  return { target, force, explicit: true, exists: exists(target) }
}

export function writeExport(target: string, body: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, body, 'utf8')
}
