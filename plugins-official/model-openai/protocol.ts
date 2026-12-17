export type ModelProtocol = 'auto' | 'chat-completions' | 'responses'

export function parseModelProtocol(value: unknown): ModelProtocol {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (normalized === 'chat' || normalized === 'chat-completions' || normalized === 'chat_completions') {
    return 'chat-completions'
  }
  if (normalized === 'response' || normalized === 'responses') return 'responses'
  return 'auto'
}

export function protocolEndpoint(
  baseUrl: string,
  protocol: Exclude<ModelProtocol, 'auto'>,
): string {
  const base = baseUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(?:chat\/completions|responses)$/i, '')
  return `${base}/${protocol === 'responses' ? 'responses' : 'chat/completions'}`
}

export function chatCompletionsUnsupported(status: number, body: string): boolean {
  if (![400, 404, 405, 406, 415, 422].includes(status)) return false
  const lower = body.toLowerCase()
  const mentionsChat =
    /(chat[\s/_-]*completions?|chatcompletions|chat\s+completion)/i.test(lower) ||
    /对话补全/.test(lower)
  const unsupported =
    /(not\s+support(?:ed)?|unsupported|does\s+not\s+support|cannot\s+support|不支持|未支持)/i.test(
      lower,
    )
  return mentionsChat && unsupported
}
