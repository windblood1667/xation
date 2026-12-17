import fs from 'node:fs'
import path from 'node:path'

import { insideWorkspace } from './paths.ts'

const DEFAULT_LIMIT = 200
const MAX_LIMIT = 1000
const MAX_GREP_FILE_BYTES = 2_000_000
const MAX_GREP_OUTPUT = 200_000

export interface GlobInput {
  readonly workspace: string
  readonly pattern: string
  readonly path?: string
  readonly limit?: number
}

export interface GrepInput {
  readonly workspace: string
  readonly pattern: string
  readonly path?: string
  readonly glob?: string
  readonly caseSensitive?: boolean
  readonly context?: number
  readonly limit?: number
}

function normalizedLimit(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.max(1, Math.min(max, Math.floor(value)))
}

function relativePath(workspace: string, target: string): string {
  return path.relative(workspace, target).split(path.sep).join('/')
}

function matches(relative: string, pattern: string): boolean {
  return (
    path.matchesGlob(relative, pattern) ||
    (!pattern.includes('/') && path.matchesGlob(path.basename(relative), pattern))
  )
}

function skippedDirectory(name: string, pattern: string): boolean {
  if (name !== '.git' && name !== 'node_modules') return false
  return !pattern.includes(name)
}

function walk(
  workspace: string,
  directory: string,
  pattern: string,
  files: string[],
  limit: number,
): void {
  if (files.length >= limit) return

  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true })
  } catch {
    return
  }

  entries.sort((left, right) => left.name.localeCompare(right.name))

  for (const entry of entries) {
    if (files.length >= limit) return

    const full = path.join(directory, entry.name)
    let safe: string
    try {
      safe = insideWorkspace(workspace, full)
    } catch {
      // 指向工作目录外的符号链接属于越界路径，不进入搜索。
      continue
    }

    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      if (!skippedDirectory(entry.name, pattern)) walk(workspace, safe, pattern, files, limit)
      continue
    }
    if (!entry.isFile()) continue

    const relative = relativePath(workspace, safe)
    if (matches(relative, pattern)) files.push(safe)
  }
}

function collectFiles(
  workspace: string,
  base: string,
  pattern: string,
  limit: number,
): string[] {
  const root = insideWorkspace(workspace, base)
  if (!fs.existsSync(root)) {
    throw new Error(`搜索目录不存在：${base}。下一步：用 list 查看工作目录`)
  }

  const stats = fs.statSync(root)
  if (!stats.isDirectory()) {
    const relative = relativePath(workspace, root)
    return matches(relative, pattern) ? [root] : []
  }

  const files: string[] = []
  walk(workspace, root, pattern, files, limit)
  return files
}

export function globFiles(input: GlobInput): string {
  const pattern = input.pattern.trim()
  if (pattern.length === 0) {
    throw new Error('glob 需要文件模式。下一步：例如传 **/*.ts')
  }

  const limit = normalizedLimit(input.limit, DEFAULT_LIMIT, MAX_LIMIT)
  const files = collectFiles(
    input.workspace,
    input.path ?? '.',
    pattern,
    limit,
  )
  if (files.length === 0) return '没有匹配项'
  return files
    .map((file) => relativePath(input.workspace, file))
    .sort()
    .join('\n')
}

function binary(file: string): boolean {
  try {
    const handle = fs.openSync(file, 'r')
    try {
      const buffer = Buffer.alloc(4096)
      const bytes = fs.readSync(handle, buffer, 0, buffer.length, 0)
      return buffer.subarray(0, bytes).includes(0)
    } finally {
      fs.closeSync(handle)
    }
  } catch {
    // 读不到的文件按二进制/不可搜索跳过，不影响其他文件。
    return true
  }
}

function quote(lines: readonly string[], index: number, context: number): string[] {
  if (context <= 0) return [lines[index] ?? '']
  const start = Math.max(0, index - context)
  const end = Math.min(lines.length, index + context + 1)
  return lines.slice(start, end)
}

export function grepFiles(input: GrepInput): string {
  const source = input.pattern
  if (source.length === 0) {
    throw new Error('grep 需要匹配模式。下一步：传一个正则或文本模式')
  }

  let expression: RegExp
  try {
    expression = new RegExp(source, input.caseSensitive === false ? 'i' : '')
  } catch (error) {
    throw new Error(
      `grep 模式无法解析：${error instanceof Error ? error.message : String(error)}。下一步：修正正则表达式`,
    )
  }

  const limit = normalizedLimit(input.limit, DEFAULT_LIMIT, MAX_LIMIT)
  const context = normalizedLimit(input.context, 0, 6)
  const files = collectFiles(
    input.workspace,
    input.path ?? '.',
    input.glob ?? '**/*',
    MAX_LIMIT,
  )
  const output: string[] = []
  let matches = 0
  let length = 0

  for (const file of files) {
    if (matches >= limit || length >= MAX_GREP_OUTPUT) break

    let stats: fs.Stats
    try {
      stats = fs.statSync(file)
    } catch {
      continue
    }
    if (!stats.isFile() || stats.size > MAX_GREP_FILE_BYTES || binary(file)) continue

    let text: string
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch {
      continue
    }

    const relative = relativePath(input.workspace, file)
    const lines = text.split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      if (matches >= limit) break
      if (!expression.test(lines[index] ?? '')) continue

      const selected = quote(lines, index, context)
      const start = Math.max(0, index - context)
      const block = selected
        .map((line, offset) => {
          const lineNumber = start + offset + 1
          const marker = lineNumber === index + 1 ? ':' : '-'
          return `${relative}:${lineNumber}${marker}${line}`
        })
        .join('\n')
      const next = output.length === 0 ? block : `\n${block}`
      if (length + next.length > MAX_GREP_OUTPUT) {
        output.push('\n[输出已截断]')
        length = MAX_GREP_OUTPUT
        break
      }
      output.push(next)
      length += next.length
      matches += 1
    }
  }

  return output.length > 0 ? output.join('').trimStart() : '没有匹配项'
}
