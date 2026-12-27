import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { xationHome } from '../../sdk/src/index.ts'

interface TrustRecord {
  readonly path: string
  readonly at: number
}

interface TrustFile {
  readonly version: number
  readonly directories: Record<string, TrustRecord>
}

export function trustPath(): string {
  return process.env['XATION_TRUST_FILE'] ?? path.join(xationHome(), 'trust.json')
}

function key(directory: string): string {
  const resolved = path.resolve(directory)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function read(file: string): TrustFile {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<TrustFile>
    if (parsed.directories !== null && typeof parsed.directories === 'object') {
      return { version: 1, directories: parsed.directories as Record<string, TrustRecord> }
    }
  } catch {
    // 没有信任文件或文件损坏都按“未信任”处理
  }
  return { version: 1, directories: {} }
}

function isTrustedRecord(value: unknown): boolean {
  return value === true || (typeof value === 'object' && value !== null)
}

export function isTrusted(directory: string, file: string = trustPath()): boolean {
  return isTrustedRecord(read(file).directories[key(directory)])
}

export function trustDirectory(directory: string, file: string = trustPath()): void {
  const data = read(file)
  const resolved = path.resolve(directory)
  data.directories[key(directory)] = { path: resolved, at: Date.now() }

  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
}
