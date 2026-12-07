import type { TurnView } from '../../contracts/channel/types.ts'

export interface HeadlessSink {
  write(line: string): void
}

export function createTurnView(sink: HeadlessSink): TurnView {
  return {
    begin() {},
    event(event) {
      sink.write(`${JSON.stringify(event)}\n`)
    },
    end() {
      sink.write(`${JSON.stringify({ type: 'done' })}\n`)
    },
  }
}
