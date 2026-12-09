import fs from 'node:fs'
import path from 'node:path'

export interface StoredRecap {
  readonly sessionId: string
  readonly at: number
  readonly messages: number
  readonly text: string
}

function fileOf(home: string, sessionId: string): string {
  const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_')
  return path.join(home, 'recaps', `${safe}.json`)
}

export function saveRecap(
  home: string,
  sessionId: string,
  messages: number,
  text: string,
  at = Date.now(),
): StoredRecap {
  const target = fileOf(home, sessionId)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const recap: StoredRecap = { sessionId, at, messages, text }
  fs.writeFileSync(target, `${JSON.stringify(recap)}\n`, 'utf8')
  return recap
}

export function loadRecap(home: string, sessionId: string): StoredRecap | null {
  const target = fileOf(home, sessionId)
  try {
    const parsed = JSON.parse(fs.readFileSync(target, 'utf8')) as Partial<StoredRecap>
    if (typeof parsed.text !== 'string' || parsed.text.length === 0) return null
    return {
      sessionId,
      at: typeof parsed.at === 'number' ? parsed.at : 0,
      messages: typeof parsed.messages === 'number' ? parsed.messages : 0,
      text: parsed.text,
    }
  } catch {
    // 没有回顾文件或文件损坏都按“没有回顾”处理；不影响恢复会话
    return null
  }
}
