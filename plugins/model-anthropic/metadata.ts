import type { EffortLevel } from './contracts/chat-model/types.ts'

const EXPLICIT_EFFORT: readonly EffortLevel[] = ['low', 'medium', 'high']
const FULL_EFFORT: readonly EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max']

// Provider-side metadata for the current model. Claude 3.x models before 3.7
// do not expose thinking budgets; 3.7/4.x do; Opus 4.6 adds xhigh/max.
// Unknown Anthropic-compatible model names keep the full five-level fallback.
export function effortsForModel(model: string): readonly EffortLevel[] {
  const normalized = model.trim().toLowerCase()
  if (normalized.length === 0) return FULL_EFFORT

  if (normalized.includes('claude-3-5') || normalized.includes('claude-3-haiku') || normalized.includes('claude-3-opus')) {
    return []
  }

  if (normalized.includes('opus-4-6') || normalized.includes('opus-4.6')) {
    return FULL_EFFORT
  }

  if (
    normalized.includes('claude-3-7') ||
    normalized.includes('claude-4') ||
    normalized.includes('claude-sonnet-4') ||
    normalized.includes('claude-opus-4') ||
    normalized.includes('claude-haiku-4')
  ) {
    return EXPLICIT_EFFORT
  }

  return FULL_EFFORT
}
