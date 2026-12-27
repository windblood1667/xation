import { parseModelProtocol } from './protocol.ts'
import type { ModelProtocol } from './protocol.ts'

export interface OpenAiModelOptions {
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly protocol: ModelProtocol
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

export function resolveOpenAiModelOptions(
  stored: Record<string, string>,
  environment: Record<string, string | undefined>,
): OpenAiModelOptions {
  return {
    baseUrl:
      value(environment, 'XATION_BASE_URL') ||
      stored['model.override.baseUrl'] ||
      stored['model.baseUrl'] ||
      '',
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
    protocol: parseModelProtocol(
      value(environment, 'XATION_MODEL_PROTOCOL') ||
        stored['model.override.protocol'] ||
        stored['model.protocol'],
    ),
    contextWindow:
      positive(environment['XATION_CONTEXT_WINDOW']) ??
      positive(stored['model.override.contextWindow']) ??
      positive(stored['model.contextWindow']) ??
      128_000,
    timeoutMs: positive(environment['XATION_TIMEOUT_MS']) ?? 60_000,
  }
}
