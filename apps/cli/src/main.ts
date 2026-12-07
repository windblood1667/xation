import { createKernel } from '@plugagent/kernel'
import { createTerminalChannel } from '@plugagent/plugin-channel-terminal'
import { createBasicLoop } from '@plugagent/plugin-loop-basic'
import { ModelNotConfiguredError, createOpenAIModel } from '@plugagent/plugin-model-openai'

function fail(error: unknown): number {
  const text = error instanceof Error ? error.message : String(error)
  console.error(text)
  return error instanceof ModelNotConfiguredError ? 2 : 1
}

async function run(): Promise<number> {
  const channel = createTerminalChannel()
  const model = createOpenAIModel({
    baseUrl: process.env['PLUGAGENT_BASE_URL'] ?? '',
    apiKey: process.env['PLUGAGENT_API_KEY'] ?? '',
    model: process.env['PLUGAGENT_MODEL'] ?? '',
  })
  const loop = createBasicLoop()
  const kernel = createKernel({
    logger: { info: (text) => console.log(text), warn: (text) => console.warn(text), error: (text) => console.error(text) },
  })

  let currentTurn: AbortController | undefined
  process.on('SIGINT', () => {
    if (currentTurn !== undefined) {
      currentTurn.abort()
      return
    }
    process.exit(0)
  })

  try {
    await kernel.boot([model, channel, loop])

    if (channel.interactive) {
      channel.write('plugagent：输入内容开始对话，Ctrl-D 退出，Ctrl-C 中断这一轮。\n\n')
    }

    for (;;) {
      const line = await channel.readLine(channel.interactive ? '> ' : '')
      if (line === null) break

      const controller = new AbortController()
      currentTurn = controller

      try {
        await loop.turn(line, { signal: controller.signal })
      } finally {
        currentTurn = undefined
      }
    }

    return 0
  } catch (error) {
    return fail(error)
  } finally {
    await kernel.shutdown()
  }
}

const code = await run()
process.exitCode = code
