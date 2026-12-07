import { runChannelConformance } from '../../../contracts/channel/testkit.ts'
import { createTurnView } from '../view.ts'

runChannelConformance('无界面通道（JSON-lines）', () => {
  let buffer = ''
  const view = createTurnView({
    write(line) {
      buffer += line
    },
  })
  return { view, output: () => buffer }
})
