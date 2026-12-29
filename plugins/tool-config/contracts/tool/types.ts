export type ToolKind = 'read' | 'edit' | 'execute' | 'network'

export interface ToolDescriptor {
  readonly name: string
  readonly kind: ToolKind
  readonly description: string
  readonly parameters: Record<string, unknown>
}

export interface ToolCall {
  readonly name: string
  readonly args: Record<string, unknown>
}

export interface ToolApprovalRequest {
  readonly id: string
  readonly tool: string
  readonly kind: ToolKind | string
  readonly args: unknown
  readonly reason: string
  readonly agent?: string
}

export type ToolChunk =
  | { readonly type: 'output'; readonly text: string }
  | { readonly type: 'progress'; readonly event: Readonly<Record<string, unknown>> }
  | { readonly type: 'approval'; readonly request: ToolApprovalRequest }
  | { readonly type: 'result'; readonly output: string }

export interface ToolStreamOptions {
  readonly signal?: AbortSignal
  readonly sessionId?: string
}

export interface Tools {
  list(): readonly ToolDescriptor[]
  call(call: ToolCall, options?: ToolStreamOptions): string | Promise<string>
  stream?(call: ToolCall, options?: ToolStreamOptions): AsyncIterable<ToolChunk>
}
