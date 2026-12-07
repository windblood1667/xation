import { runChannelConformance } from '../../../contracts/channel/testkit.ts'
import { createTurnView } from '../view.ts'

runChannelConformance('终端通道（管道模式）', () => {
  let buffer = ''
  const view = createTurnView((text) => {
    buffer += text
  })
  return { view, output: () => buffer }
})
