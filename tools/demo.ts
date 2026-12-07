import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { resolve } from 'node:path'

const pieces = ['这是本地的假模型。', '不联网，', '也不花钱。', '你刚才说的话我收到了。']

const server = createServer((request, response) => {
  if (request.method !== 'POST') {
    response.writeHead(404).end()
    return
  }

  request.resume()
  response.writeHead(200, { 'content-type': 'text/event-stream' })

  let index = 0
  const timer = setInterval(() => {
    const piece = pieces[index]

    if (piece === undefined) {
      response.write('data: [DONE]\n\n')
      response.end()
      clearInterval(timer)
      return
    }

    response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`)
    index += 1
  }, 80)

  response.on('close', () => clearInterval(timer))
})

server.listen(0, '127.0.0.1', () => {
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0

  const child = spawn(process.execPath, [resolve(import.meta.dirname, '../apps/cli/src/main.ts')], {
    stdio: 'inherit',
    env: {
      ...process.env,
      PLUGAGENT_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLUGAGENT_API_KEY: 'demo',
      PLUGAGENT_MODEL: 'demo',
    },
  })

  child.on('exit', (code) => {
    server.close()
    process.exitCode = code ?? 0
  })
})
