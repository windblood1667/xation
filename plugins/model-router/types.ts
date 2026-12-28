import type { EffortLevel, ModelChunk, ModelRequest } from './contracts/chat-model/types.ts'

export interface ModelBackendInfo {
  readonly name: string
  readonly owner: string
  readonly protocols: readonly string[]
}

export interface ModelDescription {
  readonly model: string
  readonly contextWindow?: number
  readonly efforts?: readonly EffortLevel[]
}

export interface ModelBackend {
  readonly name: string
  readonly owner: string
  readonly protocols: readonly string[]
  stream(request: ModelRequest, options: { signal: AbortSignal }): AsyncIterable<ModelChunk>
  describe(signal?: AbortSignal): Promise<ModelDescription>
  discover?(
    input: { readonly baseUrl: string; readonly apiKey: string },
    signal: AbortSignal,
  ): Promise<readonly string[]>
}

export interface DiscoverResult {
  readonly supported: boolean
  readonly models: readonly string[]
}

export interface ModelRouter {
  stream(
    request: ModelRequest,
    options: { signal: AbortSignal; protocol?: string },
  ): AsyncIterable<ModelChunk>
  describe(options?: { signal?: AbortSignal; protocol?: string }): Promise<ModelDescription>
  discover(
    input: { readonly baseUrl: string; readonly apiKey: string; readonly protocol?: string },
    signal: AbortSignal,
  ): Promise<DiscoverResult>
  backends(): { readonly backends: readonly ModelBackendInfo[]; readonly protocols: readonly string[] }
}
