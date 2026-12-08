import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { xationHome } from '../../sdk/src/index.ts'

export interface HistoryEntry {
  readonly text: string
  readonly at: number
  readonly cwd: string
}

export function historyPath(): string {
  return process.env['XATION_HISTORY_FILE'] ?? path.join(xationHome(), 'history.jsonl')
}

function readEntries(file: string): HistoryEntry[] {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    // 还没有历史文件就返回空
    return []
  }

  const entries: HistoryEntry[] = []
  for (const line of text.split('\n')) {
    if (line.trim().length === 0) continue
    try {
      const parsed = JSON.parse(line) as Partial<HistoryEntry>
      if (typeof parsed.text !== 'string' || parsed.text.length === 0) continue
      entries.push({
        text: parsed.text,
        at: typeof parsed.at === 'number' ? parsed.at : 0,
        cwd: typeof parsed.cwd === 'string' ? parsed.cwd : '',
      })
    } catch {
      // 坏行跳过，不让一行损坏整个历史
    }
  }

  return entries
}

export function loadHistory(limit = 200, file: string = historyPath()): string[] {
  return readEntries(file)
    .slice(-limit)
    .map((entry) => entry.text)
}

export function appendHistory(
  text: string,
  cwd: string = process.cwd(),
  file: string = historyPath(),
  at = Date.now(),
): boolean {
  const value = text.trim()
  if (value.length === 0) return false

  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.appendFileSync(
    file,
    `${JSON.stringify({ text: value, at, cwd } satisfies HistoryEntry)}\n`,
    'utf8',
  )
  return true
}

export function searchHistory(
  query: string,
  limit = 20,
  file: string = historyPath(),
): HistoryEntry[] {
  const needle = query.trim().toLowerCase()
  return readEntries(file)
    .filter((entry) => needle.length === 0 || entry.text.toLowerCase().includes(needle))
    .slice(-limit)
    .reverse()
}
