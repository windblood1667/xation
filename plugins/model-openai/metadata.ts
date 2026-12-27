import type { EffortLevel } from './contracts/chat-model/types.ts'

const EXPLICIT_EFFORT: readonly EffortLevel[] = ['low', 'medium', 'high']

// Provider-side metadata for the current model. Known non-reasoning families
// advertise no effort levels; unknown OpenAI-compatible names keep the safe
// three-level fallback because their gateway may accept reasoning_effort.
export function effortsForModel(model: string): readonly EffortLevel[] {
  const normalized = model.trim().toLowerCase()
  if (normalized.length === 0) return EXPLICIT_EFFORT

  if (
    normalized.startsWith('gpt-4') ||
    normalized.startsWith('gpt-3') ||
    normalized.startsWith('chatgpt-')
  ) {
    return []
  }

  if (
    normalized.startsWith('o1') ||
    normalized.startsWith('o3') ||
    normalized.startsWith('o4') ||
    normalized.startsWith('gpt-5') ||
    normalized.includes('codex')
  ) {
    return EXPLICIT_EFFORT
  }

  return EXPLICIT_EFFORT
}
