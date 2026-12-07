import type { TurnView } from '../../contracts/channel/types.ts'

export function createTurnView(write: (text: string) => void): TurnView {
  return {
    begin() {},
    event(event) {
      if (event.type === 'text') {
        write(event.text)
        return
      }
      write(`\n工› ${event.name}: ${event.output.slice(0, 200)}\n`)
    },
    end() {
      write('\n')
    },
  }
}
