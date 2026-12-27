import type { EffortLevel } from './contracts/chat-model/types.ts'

export const EFFORT_LEVELS: readonly EffortLevel[] = [
  'auto',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]

const FALLBACK_EXPLICIT: readonly EffortLevel[] = ['low', 'medium', 'high']

export function isEffortLevel(value: unknown): value is EffortLevel {
  return typeof value === 'string' && (EFFORT_LEVELS as readonly string[]).includes(value)
}

export function parseEffort(value: string | undefined): EffortLevel | null {
  return isEffortLevel(value) ? value : null
}

export function effortHasSplash(value: EffortLevel | null): boolean {
  return value === 'high' || value === 'xhigh' || value === 'max'
}

export function effortChoices(advertised: unknown): EffortLevel[] {
  const explicit = Array.isArray(advertised)
    ? [
        ...new Set(
          advertised.filter(
            (value): value is EffortLevel => isEffortLevel(value) && value !== 'auto',
          ),
        ),
      ]
    : [...FALLBACK_EXPLICIT]
  return ['auto', ...explicit]
}
