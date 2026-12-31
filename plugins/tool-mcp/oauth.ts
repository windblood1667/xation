import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'

export interface McpOAuthConfig {
  readonly authorizationUrl: string
  readonly tokenUrl: string
  readonly clientId: string
  readonly clientSecret?: string
  readonly scope?: string
  readonly redirectUri?: string
}

export interface OAuthTokenRecord {
  readonly accessToken: string
  readonly tokenType: string
  readonly refreshToken?: string
  readonly scope?: string
  readonly expiresAt?: number
}

export interface PkcePair {
  readonly codeVerifier: string
  readonly codeChallenge: string
  readonly method: 'S256'
}

export class McpOAuthError extends Error {
  readonly kind = 'mcp-oauth'
  constructor(message: string) {
    super(message)
    this.name = 'McpOAuthError'
  }
}

export type FetchLike = (
  url: string,
  init: {
    readonly method: string
    readonly headers: Record<string, string>
    readonly body: string
    readonly signal: AbortSignal
  },
) => Promise<{
  readonly ok: boolean
  readonly status: number
  json(): Promise<unknown>
}>

const EXPIRY_SKEW_MS = 60_000
const TOKEN_TIMEOUT_MS = 15_000

export function generatePkce(): PkcePair {
  const codeVerifier = randomBytes(32).toString('base64url')
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url')
  return { codeVerifier, codeChallenge, method: 'S256' }
}

export function buildAuthorizationUrl(
  config: McpOAuthConfig,
  params: {
    readonly state: string
    readonly codeChallenge: string
    readonly redirectUri: string
  },
): string {
  const url = new URL(config.authorizationUrl)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', config.clientId)
  url.searchParams.set('redirect_uri', params.redirectUri)
  url.searchParams.set('state', params.state)
  url.searchParams.set('code_challenge', params.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  if (config.scope !== undefined && config.scope.trim().length > 0) {
    url.searchParams.set('scope', config.scope.trim())
  }
  return url.toString()
}

function parseTokenResponse(raw: unknown, now: number, previousRefresh?: string): OAuthTokenRecord {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new McpOAuthError('OAuth 令牌响应不是有效对象')
  }
  const record = raw as Record<string, unknown>
  const accessToken = typeof record['access_token'] === 'string' ? record['access_token'] : ''
  if (accessToken.length === 0) {
    throw new McpOAuthError('OAuth 令牌响应缺少 access_token')
  }
  const tokenType =
    typeof record['token_type'] === 'string' && record['token_type'].length > 0
      ? record['token_type']
      : 'Bearer'
  const refreshToken =
    typeof record['refresh_token'] === 'string' && record['refresh_token'].length > 0
      ? record['refresh_token']
      : previousRefresh
  const scope = typeof record['scope'] === 'string' ? record['scope'] : undefined
  const expiresIn = typeof record['expires_in'] === 'number' ? record['expires_in'] : undefined
  const expiresAt =
    expiresIn !== undefined && Number.isFinite(expiresIn) && expiresIn > 0
      ? now + Math.floor(expiresIn * 1000)
      : undefined
  return {
    accessToken,
    tokenType,
    ...(refreshToken === undefined ? {} : { refreshToken }),
    ...(scope === undefined ? {} : { scope }),
    ...(expiresAt === undefined ? {} : { expiresAt }),
  }
}

export async function exchangeAuthorizationCode(
  config: McpOAuthConfig,
  params: {
    readonly code: string
    readonly codeVerifier: string
    readonly redirectUri: string
  },
  options: {
    readonly fetchImpl?: FetchLike
    readonly now?: () => number
    readonly signal?: AbortSignal
  } = {},
): Promise<OAuthTokenRecord> {
  const fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike)
  const now = options.now ?? Date.now
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: config.clientId,
    code_verifier: params.codeVerifier,
  })
  if (config.clientSecret !== undefined && config.clientSecret.length > 0) {
    form.set('client_secret', config.clientSecret)
  }
  const timeout = AbortSignal.timeout(TOKEN_TIMEOUT_MS)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  const response = await fetchImpl(config.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: form.toString(),
    signal,
  })
  if (!response.ok) {
    throw new McpOAuthError(`OAuth 换取令牌失败（HTTP ${response.status}）`)
  }
  return parseTokenResponse(await response.json(), now())
}

export async function refreshAccessToken(
  config: McpOAuthConfig,
  refreshToken: string,
  options: {
    readonly fetchImpl?: FetchLike
    readonly now?: () => number
    readonly signal?: AbortSignal
  } = {},
): Promise<OAuthTokenRecord> {
  const fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike)
  const now = options.now ?? Date.now
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: config.clientId,
  })
  if (config.clientSecret !== undefined && config.clientSecret.length > 0) {
    form.set('client_secret', config.clientSecret)
  }
  const timeout = AbortSignal.timeout(TOKEN_TIMEOUT_MS)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  const response = await fetchImpl(config.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: form.toString(),
    signal,
  })
  if (!response.ok) {
    throw new McpOAuthError(`OAuth 刷新令牌失败（HTTP ${response.status}）`)
  }
  return parseTokenResponse(await response.json(), now(), refreshToken)
}

export function isTokenExpired(token: OAuthTokenRecord, now: number = Date.now()): boolean {
  if (token.expiresAt === undefined) return false
  return now + EXPIRY_SKEW_MS >= token.expiresAt
}

function tokenStoreFile(home: string = xationHome()): string {
  return process.env['XATION_MCP_OAUTH_FILE'] ?? path.join(home, 'mcp-oauth.json')
}

function readStore(file: string): Record<string, OAuthTokenRecord> {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, OAuthTokenRecord>
  } catch {
    // 尚未完成授权或存储文件损坏时视为空
    return {}
  }
}

export function loadOAuthToken(serverName: string, home?: string): OAuthTokenRecord | null {
  const store = readStore(tokenStoreFile(home))
  return store[serverName] ?? null
}

export function saveOAuthToken(serverName: string, token: OAuthTokenRecord, home?: string): void {
  const file = tokenStoreFile(home)
  const store = readStore(file)
  store[serverName] = token
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(temp, `${JSON.stringify(store, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(temp, file)
}

export function clearOAuthToken(serverName: string, home?: string): void {
  const file = tokenStoreFile(home)
  const store = readStore(file)
  if (!(serverName in store)) return
  delete store[serverName]
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(temp, `${JSON.stringify(store, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(temp, file)
}

export async function resolveOAuthHeader(
  serverName: string,
  config: McpOAuthConfig,
  options: {
    readonly home?: string
    readonly fetchImpl?: FetchLike
    readonly now?: () => number
    readonly signal?: AbortSignal
  } = {},
): Promise<string> {
  const now = options.now ?? Date.now
  const stored = loadOAuthToken(serverName, options.home)
  if (stored === null) {
    throw new McpOAuthError(`MCP 服务器 ${serverName} 尚未完成 OAuth 授权`)
  }
  if (!isTokenExpired(stored, now())) {
    return `${stored.tokenType} ${stored.accessToken}`
  }
  if (stored.refreshToken === undefined || stored.refreshToken.length === 0) {
    throw new McpOAuthError(`MCP 服务器 ${serverName} 的 OAuth 令牌已过期且没有 refresh_token`)
  }
  const refreshed = await refreshAccessToken(config, stored.refreshToken, options)
  saveOAuthToken(serverName, refreshed, options.home)
  return `${refreshed.tokenType} ${refreshed.accessToken}`
}
