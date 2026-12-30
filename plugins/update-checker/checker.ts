import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'

export const DEFAULT_UPDATE_URL =
  'https://api.github.com/repos/windblood1667/xation/releases/latest'
export const DEFAULT_TIMEOUT_MS = 8000
export const SETTING_UPDATE_CHECK = 'update.check'

export type UpdateStatusKind = 'up-to-date' | 'update-available' | 'disabled' | 'error'

export interface UpdateCheckResult {
  readonly status: UpdateStatusKind
  readonly currentVersion: string
  readonly latestVersion?: string
  readonly releaseUrl?: string
  readonly notes?: string
  readonly checksumUrl?: string
  readonly checkedAt: number
  readonly error?: string
}

export interface UpdateCheckerStatus {
  readonly enabled: boolean
  readonly endpoint: string
  readonly currentVersion: string
  readonly last: UpdateCheckResult | null
}

export class UpdateCheckError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UpdateCheckError'
  }
}

export interface SettingsClient {
  call(method: string, payload?: unknown): Promise<unknown>
}

export interface FetchResponse {
  readonly ok: boolean
  readonly status: number
  json(): Promise<unknown>
}

export type FetchLike = (
  url: string,
  init: { readonly headers: Record<string, string>; readonly signal: AbortSignal },
) => Promise<FetchResponse>

interface ParsedVersion {
  readonly major: number
  readonly minor: number
  readonly patch: number
  readonly prerelease: string
}

function parseVersion(raw: string): ParsedVersion | null {
  const cleaned = raw.trim().replace(/^v/i, '')
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(cleaned)
  if (match === null) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? '',
  }
}

export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left)
  const b = parseVersion(right)
  if (a === null || b === null) {
    return left.trim().localeCompare(right.trim())
  }
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  if (a.patch !== b.patch) return a.patch - b.patch
  if (a.prerelease === b.prerelease) return 0
  if (a.prerelease.length === 0) return 1
  if (b.prerelease.length === 0) return -1
  return a.prerelease.localeCompare(b.prerelease)
}

export function isUpdateEnabled(raw: string | null | undefined): boolean {
  if (raw === null || raw === undefined) return true
  const normalized = raw.trim().toLowerCase()
  return normalized !== 'false' && normalized !== 'off' && normalized !== '0'
}

export function readInstalledVersion(fallback = '0.1.0'): string {
  const envVersion = process.env['XATION_VERSION']?.trim()
  if (envVersion !== undefined && envVersion.length > 0) return envVersion.replace(/^v/i, '')
  const file = path.join(xationHome(), 'version')
  try {
    const content = fs.readFileSync(file, 'utf8').trim()
    if (content.length > 0) return content.replace(/^v/i, '')
  } catch {
    // 没有版本文件时回退到默认值
  }
  return fallback.replace(/^v/i, '')
}

function summarizeNotes(body: unknown): string | undefined {
  if (typeof body !== 'string') return undefined
  const lines = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  if (lines.length === 0) return undefined
  const summary = lines.slice(0, 3).join('\n')
  return summary.length > 400 ? `${summary.slice(0, 397)}...` : summary
}

function findChecksumUrl(assets: unknown): string | undefined {
  if (!Array.isArray(assets)) return undefined
  for (const asset of assets) {
    if (asset === null || typeof asset !== 'object') continue
    const record = asset as Record<string, unknown>
    const name = typeof record['name'] === 'string' ? record['name'] : ''
    const url = typeof record['browser_download_url'] === 'string' ? record['browser_download_url'] : ''
    if (/sha256sums/i.test(name) && url.startsWith('https://')) return url
  }
  return undefined
}

function parseRelease(payload: unknown): {
  readonly latestVersion: string
  readonly releaseUrl?: string
  readonly notes?: string
  readonly checksumUrl?: string
} {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new UpdateCheckError('更新响应格式不正确')
  }
  const record = payload as Record<string, unknown>
  const tag = typeof record['tag_name'] === 'string' ? record['tag_name'].trim() : ''
  const versionField = typeof record['version'] === 'string' ? record['version'].trim() : ''
  const rawVersion = tag || versionField
  if (rawVersion.length === 0) {
    throw new UpdateCheckError('更新响应缺少版本号')
  }
  const releaseUrl =
    typeof record['html_url'] === 'string' && /^https?:\/\//.test(record['html_url'])
      ? record['html_url']
      : typeof record['releaseUrl'] === 'string' && /^https?:\/\//.test(record['releaseUrl'])
        ? record['releaseUrl']
        : undefined
  const notes = summarizeNotes(record['body'] ?? record['notes'])
  const checksumUrl =
    findChecksumUrl(record['assets']) ??
    (typeof record['checksumUrl'] === 'string' && /^https?:\/\//.test(record['checksumUrl'])
      ? record['checksumUrl']
      : undefined)

  return {
    latestVersion: rawVersion.replace(/^v/i, ''),
    ...(releaseUrl === undefined ? {} : { releaseUrl }),
    ...(notes === undefined ? {} : { notes }),
    ...(checksumUrl === undefined ? {} : { checksumUrl }),
  }
}

export interface CreateCheckerOptions {
  readonly endpoint?: string
  readonly fetcher?: FetchLike
  readonly now?: () => number
  readonly currentVersion?: string
}

export function createUpdateChecker(
  settings: SettingsClient,
  options: CreateCheckerOptions = {},
) {
  const endpoint =
    options.endpoint ?? process.env['XATION_UPDATE_URL']?.trim() ?? DEFAULT_UPDATE_URL
  const fetcher: FetchLike =
    options.fetcher ?? ((url, init) => fetch(url, init) as Promise<FetchResponse>)
  const now = options.now ?? (() => Date.now())
  let last: UpdateCheckResult | null = null

  async function enabled(): Promise<boolean> {
    const raw = (await settings.call('get', { key: SETTING_UPDATE_CHECK })) as string | null
    return isUpdateEnabled(raw)
  }

  async function setEnabled(value: boolean): Promise<{ enabled: boolean }> {
    await settings.call('set', {
      key: SETTING_UPDATE_CHECK,
      value: value ? 'true' : 'false',
    })
    return { enabled: value }
  }

  async function check(
    input: {
      readonly currentVersion?: string
      readonly force?: boolean
      readonly timeoutMs?: number
    } = {},
    signal?: AbortSignal,
  ): Promise<UpdateCheckResult> {
    const currentVersion = (
      input.currentVersion ??
      options.currentVersion ??
      readInstalledVersion()
    ).replace(/^v/i, '')

    const allow = input.force === true || (await enabled())
    if (!allow) {
      const result: UpdateCheckResult = {
        status: 'disabled',
        currentVersion,
        checkedAt: now(),
      }
      last = result
      return result
    }

    const timeoutMs =
      typeof input.timeoutMs === 'number' && input.timeoutMs > 0
        ? input.timeoutMs
        : DEFAULT_TIMEOUT_MS
    const controller = new AbortController()
    const onAbort = () => controller.abort(signal?.reason)
    if (signal !== undefined) {
      if (signal.aborted) controller.abort(signal.reason)
      else signal.addEventListener('abort', onAbort, { once: true })
    }
    const timer = setTimeout(() => {
      controller.abort(new UpdateCheckError(`检查更新超时（${timeoutMs}ms）`))
    }, timeoutMs)

    try {
      const response = await fetcher(endpoint, {
        headers: {
          accept: 'application/vnd.github+json',
          'user-agent': `xation-update-checker/${currentVersion}`,
        },
        signal: controller.signal,
      })
      if (!response.ok) {
        throw new UpdateCheckError(`更新源返回 HTTP ${response.status}`)
      }
      const parsed = parseRelease(await response.json())
      const hasUpdate = compareVersions(parsed.latestVersion, currentVersion) > 0
      const result: UpdateCheckResult = {
        status: hasUpdate ? 'update-available' : 'up-to-date',
        currentVersion,
        latestVersion: parsed.latestVersion,
        ...(parsed.releaseUrl === undefined ? {} : { releaseUrl: parsed.releaseUrl }),
        ...(parsed.notes === undefined ? {} : { notes: parsed.notes }),
        ...(parsed.checksumUrl === undefined ? {} : { checksumUrl: parsed.checksumUrl }),
        checkedAt: now(),
      }
      last = result
      return result
    } catch (error) {
      if (signal?.aborted) {
        const abortError = new Error('更新检查已取消')
        abortError.name = 'AbortError'
        throw abortError
      }
      const reason =
        error instanceof UpdateCheckError
          ? error.message
          : error instanceof Error && error.name === 'AbortError'
            ? `检查更新超时（${timeoutMs}ms）`
            : error instanceof Error
              ? error.message
              : String(error)
      const result: UpdateCheckResult = {
        status: 'error',
        currentVersion,
        checkedAt: now(),
        error: reason,
      }
      last = result
      return result
    } finally {
      clearTimeout(timer)
      if (signal !== undefined) signal.removeEventListener('abort', onAbort)
    }
  }

  async function status(): Promise<UpdateCheckerStatus> {
    return {
      enabled: await enabled(),
      endpoint,
      currentVersion: options.currentVersion ?? readInstalledVersion(),
      last,
    }
  }

  function describe() {
    return {
      name: 'update-checker',
      version: '0.1.0',
      endpoint,
      methods: ['check', 'status', 'setEnabled', 'describe'],
    }
  }

  return { check, status, setEnabled, describe }
}
