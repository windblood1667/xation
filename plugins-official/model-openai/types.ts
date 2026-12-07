export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: string
}

export interface ModelRequest {
  readonly messages: readonly ChatMessage[]
}

export type ModelChunk =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'done'; readonly reason: 'stop' | 'length' | 'aborted' }

export interface ChatModel {
  stream(request: ModelRequest, options: { signal: AbortSignal }): AsyncIterable<ModelChunk>
}
