export interface AnthropicRuntimeOptions {
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly contextWindow: number
  readonly timeoutMs: number
}

function value(environment: Record<string, string | undefined>, name: string): string {
  return environment[name] ?? ''
}

function positive(value: string | undefined): number | undefined {
  const parsed = Number(value ?? '')
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

export function resolveAnthropicOptions(
  stored: Record<string, string>,
  environment: Record<string, string | undefined>,
): AnthropicRuntimeOptions {
  return {
    baseUrl:
      value(environment, 'XATION_BASE_URL') ||
      stored['model.override.baseUrl'] ||
      stored['model.baseUrl'] ||
      'https://api.anthropic.com/v1',
    apiKey:
      value(environment, 'XATION_API_KEY') ||
      stored['model.override.apiKey'] ||
      stored['model.apiKey'] ||
      '',
    model:
      value(environment, 'XATION_MODEL') ||
      stored['model.override.model'] ||
      stored['model.model'] ||
      '',
    contextWindow:
      positive(environment['XATION_CONTEXT_WINDOW']) ??
      positive(stored['model.override.contextWindow']) ??
      positive(stored['model.contextWindow']) ??
      200_000,
    timeoutMs: positive(environment['XATION_TIMEOUT_MS']) ?? 60_000,
  }
}
