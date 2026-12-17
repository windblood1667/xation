import type { TurnView } from '../../contracts/channel/types.ts'
import type { TuiLanguage } from '../../tui/src/index.ts'
import { terminalCopy } from './copy.ts'

export function createTurnView(
  write: (text: string) => void,
  language: TuiLanguage = 'en',
): TurnView {
  const copy = terminalCopy(language)
  return {
    begin() {},
    event(event) {
      if (event.type === 'text') {
        write(event.text)
        return
      }
      write(`\n${copy.pipe.toolPrefix} ${event.name}: ${event.output.slice(0, 200)}\n`)
    },
    end() {
      write('\n')
    },
  }
}
