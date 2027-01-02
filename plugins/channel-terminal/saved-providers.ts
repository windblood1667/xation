export interface SavedProviderOption {
  readonly name: string
  readonly models: readonly string[]
}

const RESERVED_PROVIDER_CHOICES = new Set(['current', 'endpoint', 'allow-all', 'ask'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseJsonArray(raw: string | undefined): unknown[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    // 设置文件里的列表损坏时按空列表处理，避免阻塞设置面板或回顾请求
    return []
  }
}

function isUsableProviderName(name: string): boolean {
  return name.length > 0 && !name.includes('/') && !RESERVED_PROVIDER_CHOICES.has(name)
}

export function savedProviderOptions(
  stored: Readonly<Record<string, string>>,
): SavedProviderOption[] {
  const providersByKey = new Map<
    string,
    { name: string; profileModels: string[]; activeModels: string[]; catalogModels: string[] }
  >()

  function ensureEntry(name: string) {
    const key = name.toLowerCase()
    const existing = providersByKey.get(key)
    if (existing !== undefined) return existing
    const created = {
      name,
      profileModels: [],
      activeModels: [],
      catalogModels: [],
    }
    providersByKey.set(key, created)
    return created
  }

  for (const raw of parseJsonArray(stored['model.providers'])) {
    if (!isRecord(raw)) continue
    const name = typeof raw['name'] === 'string' ? raw['name'].trim() : ''
    const baseUrl = typeof raw['baseUrl'] === 'string' ? raw['baseUrl'].trim() : ''
    if (!isUsableProviderName(name) || baseUrl.length === 0) continue
    const entry = ensureEntry(name)
    if (Array.isArray(raw['models'])) {
      for (const model of raw['models']) {
        if (typeof model !== 'string') continue
        const trimmed = model.trim()
        if (trimmed.length > 0) entry.catalogModels.push(trimmed)
      }
    }
  }

  for (const raw of parseJsonArray(stored['model.profiles'])) {
    if (!isRecord(raw)) continue
    const provider = typeof raw['provider'] === 'string' ? raw['provider'].trim() : ''
    const baseUrl = typeof raw['baseUrl'] === 'string' ? raw['baseUrl'].trim() : ''
    const model = typeof raw['model'] === 'string' ? raw['model'].trim() : ''
    if (!isUsableProviderName(provider) || baseUrl.length === 0 || model.length === 0) continue
    const entry = ensureEntry(provider)
    entry.profileModels.push(model)
  }

  const activeProvider = (stored['model.provider'] ?? '').trim()
  const activeBaseUrl = (stored['model.baseUrl'] ?? '').trim()
  const activeModel = (stored['model.model'] ?? '').trim()
  if (isUsableProviderName(activeProvider) && activeBaseUrl.length > 0) {
    const entry = ensureEntry(activeProvider)
    if (activeModel.length > 0) entry.activeModels.push(activeModel)
  }

  const result: SavedProviderOption[] = []
  for (const entry of providersByKey.values()) {
    const seen = new Set<string>()
    const models: string[] = []
    for (const model of [...entry.profileModels, ...entry.activeModels, ...entry.catalogModels]) {
      if (seen.has(model)) continue
      seen.add(model)
      models.push(model)
    }
    result.push({ name: entry.name, models })
  }
  return result
}

export function findSavedProvider(
  options: readonly SavedProviderOption[],
  providerName: string,
): SavedProviderOption | undefined {
  const needle = providerName.trim().toLowerCase()
  if (needle.length === 0) return undefined
  return options.find((entry) => entry.name.toLowerCase() === needle)
}

export function resolveSavedProviderTarget(
  providerValue: string,
  explicitModel: string | undefined,
  stored: Readonly<Record<string, string>>,
): string | null {
  const trimmedProvider = providerValue.trim()
  if (trimmedProvider.length === 0 || RESERVED_PROVIDER_CHOICES.has(trimmedProvider)) return null
  if (trimmedProvider.includes('/')) {
    const slash = trimmedProvider.indexOf('/')
    const left = trimmedProvider.slice(0, slash).trim()
    const right = trimmedProvider.slice(slash + 1).trim()
    return left.length > 0 && right.length > 0 ? trimmedProvider : null
  }
  const found = findSavedProvider(savedProviderOptions(stored), trimmedProvider)
  const trimmedModel = (explicitModel ?? '').trim()
  if (found !== undefined) {
    const chosenModel = trimmedModel.length > 0 ? trimmedModel : (found.models[0] ?? '')
    return chosenModel.length > 0 ? `${found.name}/${chosenModel}` : null
  }
  return trimmedModel.length > 0 ? `${trimmedProvider}/${trimmedModel}` : null
}
