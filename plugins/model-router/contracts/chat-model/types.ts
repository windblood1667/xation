export interface ToolCall {
  readonly id: string
  readonly name: string
  readonly args: unknown
}

export interface ToolDescriptor {
  readonly name: string
  readonly description: string
  readonly parameters: Record<string, unknown>
}

export type ImageMimeType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

export interface ImageAttachment {
  readonly mimeType: ImageMimeType
  readonly data: string
  readonly name?: string
}

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  readonly content: string
  readonly images?: readonly ImageAttachment[]
  readonly toolCalls?: readonly ToolCall[]
  readonly toolCallId?: string
  readonly toolName?: string
}

export type EffortLevel = 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface ModelConnection {
  readonly provider?: string
  readonly protocol?: string
  readonly baseUrl?: string
  readonly apiKey?: string
  readonly contextWindow?: number
}

export interface ModelRequest {
  readonly messages: readonly ChatMessage[]
  readonly tools?: readonly ToolDescriptor[]
  readonly effort?: EffortLevel
  readonly model?: string
  readonly connection?: ModelConnection
}

export type ModelChunk =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'thinking'; readonly text: string }
  | { readonly type: 'tool_call'; readonly call: ToolCall }
  | {
      readonly type: 'usage'
      readonly inputTokens: number
      readonly outputTokens: number
      readonly contextWindow: number
      readonly cacheReadTokens?: number
      readonly cacheWriteTokens?: number
    }
  | { readonly type: 'done'; readonly reason: 'stop' | 'length' | 'aborted' | 'tool_calls' }

export interface ChatModel {
  stream(request: ModelRequest, options: { signal: AbortSignal }): AsyncIterable<ModelChunk>
  describe?(): {
    readonly model: string
    readonly contextWindow?: number
    readonly efforts?: readonly EffortLevel[]
  }
}
