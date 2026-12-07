export type ChannelEvent =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'tool'; readonly name: string; readonly output: string }

export interface TurnView {
  begin(): void
  event(event: ChannelEvent): void
  end(): void
}
