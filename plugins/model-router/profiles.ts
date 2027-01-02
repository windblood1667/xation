import type { ModelConnection, ModelRequest } from './contracts/chat-model/types.ts'

interface SavedProfile {
  readonly provider: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly protocol?: string
  readonly contextWindow?: number
}

interface SavedProvider {
  readonly name: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly protocol?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseArray(raw: string | undefined): unknown[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    // 设置文件里的列表损坏时按空列表处理，不影响主连接路由
    return []
  }
}

function parseProfiles(raw: string | undefined): SavedProfile[] {
  const result: SavedProfile[] = []
  for (const entry of parseArray(raw)) {
    if (!isRecord(entry)) continue
    const provider = typeof entry['provider'] === 'string' ? entry['provider'].trim() : ''
    const baseUrl = typeof entry['baseUrl'] === 'string' ? entry['baseUrl'].trim() : ''
    const apiKey = typeof entry['apiKey'] === 'string' ? entry['apiKey'].trim() : ''
    const model = typeof entry['model'] === 'string' ? entry['model'].trim() : ''
    const protocol = typeof entry['protocol'] === 'string' ? entry['protocol'].trim() : ''
    const contextWindow =
      typeof entry['contextWindow'] === 'number' &&
      Number.isFinite(entry['contextWindow']) &&
      entry['contextWindow'] > 0
        ? Math.floor(entry['contextWindow'])
        : undefined
    if (provider.length === 0 || baseUrl.length === 0 || model.length === 0) continue
    result.push({
      provider,
      baseUrl,
      apiKey,
      model,
      ...(protocol.length > 0 ? { protocol } : {}),
      ...(contextWindow === undefined ? {} : { contextWindow }),
    })
  }
  return result
}

function parseProviders(raw: string | undefined): SavedProvider[] {
  const result: SavedProvider[] = []
  for (const entry of parseArray(raw)) {
    if (!isRecord(entry)) continue
    const name = typeof entry['name'] === 'string' ? entry['name'].trim() : ''
    const baseUrl = typeof entry['baseUrl'] === 'string' ? entry['baseUrl'].trim() : ''
    const apiKey = typeof entry['apiKey'] === 'string' ? entry['apiKey'].trim() : ''
    const protocol = typeof entry['protocol'] === 'string' ? entry['protocol'].trim() : ''
    if (name.length === 0 || baseUrl.length === 0) continue
    result.push({
      name,
      baseUrl,
      apiKey,
      ...(protocol.length > 0 ? { protocol } : {}),
    })
  }
  return result
}

export interface ResolvedRequestTarget {
  readonly request: ModelRequest
  readonly protocol?: string
}

export function resolveRequestTarget(
  request: ModelRequest,
  stored: Readonly<Record<string, string>>,
): ResolvedRequestTarget {
  if (request.connection !== undefined) {
    const protocol = request.connection.protocol?.trim() ?? ''
    return {
      request,
      ...(protocol.length > 0 ? { protocol } : {}),
    }
  }

  const rawModel = typeof request.model === 'string' ? request.model.trim() : ''
  const slash = rawModel.indexOf('/')
  if (slash <= 0 || slash >= rawModel.length - 1) return { request }

  const prefix = rawModel.slice(0, slash).trim()
  const rest = rawModel.slice(slash + 1).trim()
  if (prefix.length === 0 || rest.length === 0) return { request }

  const needle = prefix.toLowerCase()
  const profiles = parseProfiles(stored['model.profiles'])
  const exact = profiles.find(
    (entry) => entry.provider.toLowerCase() === needle && entry.model === rest,
  )
  if (exact !== undefined) {
    const connection: ModelConnection = {
      provider: exact.provider,
      baseUrl: exact.baseUrl,
      apiKey: exact.apiKey,
      ...(exact.protocol !== undefined ? { protocol: exact.protocol } : {}),
      ...(exact.contextWindow !== undefined ? { contextWindow: exact.contextWindow } : {}),
    }
    return {
      request: { ...request, model: rest, connection },
      ...(exact.protocol !== undefined ? { protocol: exact.protocol } : {}),
    }
  }

  const provider = parseProviders(stored['model.providers']).find(
    (entry) => entry.name.toLowerCase() === needle,
  )
  if (provider !== undefined) {
    const connection: ModelConnection = {
      provider: provider.name,
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey,
      ...(provider.protocol !== undefined ? { protocol: provider.protocol } : {}),
    }
    return {
      request: { ...request, model: rest, connection },
      ...(provider.protocol !== undefined ? { protocol: provider.protocol } : {}),
    }
  }

  const anyProfile = profiles.find((entry) => entry.provider.toLowerCase() === needle)
  if (anyProfile !== undefined) {
    const connection: ModelConnection = {
      provider: anyProfile.provider,
      baseUrl: anyProfile.baseUrl,
      apiKey: anyProfile.apiKey,
      ...(anyProfile.protocol !== undefined ? { protocol: anyProfile.protocol } : {}),
      ...(anyProfile.contextWindow !== undefined ? { contextWindow: anyProfile.contextWindow } : {}),
    }
    return {
      request: { ...request, model: rest, connection },
      ...(anyProfile.protocol !== undefined ? { protocol: anyProfile.protocol } : {}),
    }
  }

  const activeProvider = (stored['model.provider'] ?? '').trim()
  const activeBaseUrl = (stored['model.baseUrl'] ?? '').trim()
  if (activeProvider.length > 0 && activeBaseUrl.length > 0 && activeProvider.toLowerCase() === needle) {
    const activeApiKey = (stored['model.apiKey'] ?? '').trim()
    const activeProtocol = (stored['model.protocol'] ?? '').trim()
    const parsedWindow = Number(stored['model.contextWindow'] ?? '')
    const contextWindow =
      Number.isFinite(parsedWindow) && parsedWindow > 0 ? Math.floor(parsedWindow) : undefined
    const connection: ModelConnection = {
      provider: activeProvider,
      baseUrl: activeBaseUrl,
      apiKey: activeApiKey,
      ...(activeProtocol.length > 0 ? { protocol: activeProtocol } : {}),
      ...(contextWindow !== undefined ? { contextWindow } : {}),
    }
    return {
      request: { ...request, model: rest, connection },
      ...(activeProtocol.length > 0 ? { protocol: activeProtocol } : {}),
    }
  }

  return { request }
}
