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

export interface Tools {
  list(): readonly ToolDescriptor[]
  call(call: ToolCall): string | Promise<string>
}
