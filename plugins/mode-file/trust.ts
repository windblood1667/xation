import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'

interface TrustFile {
  readonly directories?: Record<string, unknown>
}

function isTrustedRecord(value: unknown): boolean {
  return value === true || (typeof value === 'object' && value !== null)
}

export function isTrusted(directory: string): boolean {
  const file = process.env['XATION_TRUST_FILE'] ?? path.join(xationHome(), 'trust.json')

  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as TrustFile
    if (parsed.directories === null || typeof parsed.directories !== 'object') return false
    const resolved = path.resolve(directory)
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved
    return isTrustedRecord(parsed.directories[key])
  } catch {
    // 没有信任文件或文件损坏都按“未信任”处理
    return false
  }
}
