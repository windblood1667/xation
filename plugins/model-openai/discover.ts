function validEndpoint(value: string): boolean {
  if (!URL.canParse(value) || /\p{Cc}/u.test(value)) return false
  const url = new URL(value)
  return (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    !url.username &&
    !url.password &&
    !url.hash &&
    !url.search
  )
}

function catalogIds(value: unknown): string[] {
  if (value === null || typeof value !== 'object') return []
  const list: unknown = Array.isArray(value)
    ? value
    : 'data' in value
      ? value.data
      : 'models' in value
        ? value.models
        : null
  if (!Array.isArray(list)) return []
  const names = new Set<string>()
  for (const item of list) {
    const raw: unknown =
      typeof item === 'string'
        ? item
        : item !== null && typeof item === 'object'
          ? (Reflect.get(item, 'id') ?? Reflect.get(item, 'name'))
          : undefined
    if (typeof raw !== 'string' || /\p{Cc}/u.test(raw)) continue
    const name = raw.trim()
    if (name.length > 0 && name.length <= 256) names.add(name)
  }
  return [...names]
}

export async function discoverOpenAiModels(
  baseUrl: string,
  apiKey: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  signal.throwIfAborted()
  if (!validEndpoint(baseUrl)) return []
  const headers = new Headers({ Accept: 'application/json' })
  if (apiKey.length > 0) headers.set('Authorization', `Bearer ${apiKey}`)
  try {
    const response = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/models`, {
      headers,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return []
    }
    const names = catalogIds(await response.json())
    signal.throwIfAborted()
    return names.filter((name) => apiKey.length === 0 || name !== apiKey)
  } catch {
    // 目录拉取失败时返回空列表，用户仍可手动填写模型名
    signal.throwIfAborted()
    return []
  }
}
